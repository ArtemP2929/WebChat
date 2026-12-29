import hashlib
import hmac
import os
import re
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

import jwt
import psycopg2
import psycopg2.extras
from fastapi import Depends, FastAPI, File, Header, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent.parent
DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is not set — PostgreSQL connection string is required")
JWT_SECRET = os.environ.get("JWT_SECRET", "dev-secret-change-me")
JWT_ALG = "HS256"
TOKEN_TTL = 60 * 60 * 24 * 30  # 30 days
STATIC_DIR = BASE_DIR / "frontend" / "dist"
UPLOAD_DIR = Path(os.environ.get("UPLOAD_DIR", BASE_DIR / "uploads"))
STICKERS_DIR = BASE_DIR / "static" / "stickers"
USERNAME_RE = re.compile(r"^[a-zA-Z0-9_]{3,20}$")
ALLOWED_IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
ALLOWED_VOICE_EXT = {".webm", ".ogg", ".oga", ".opus", ".mp4", ".m4a", ".wav"}
ALLOWED_VIDEO_EXT = {".webm", ".mp4", ".mov", ".m4v"}
ALLOWED_FILE_EXT = {
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
    ".txt", ".md", ".csv", ".json", ".zip", ".rar", ".7z",
    ".mp3", ".wav", ".png", ".jpg", ".jpeg", ".webp", ".gif",
}
MAX_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB
UPLOAD_KINDS = {
    "image": ("images", ALLOWED_IMAGE_EXT, MAX_UPLOAD_BYTES),
    "voice": ("voice", ALLOWED_VOICE_EXT, MAX_UPLOAD_BYTES),
    "video": ("videos", ALLOWED_VIDEO_EXT, 50 * 1024 * 1024),  # 50 MB
    "file": ("files", ALLOWED_FILE_EXT, 25 * 1024 * 1024),    # 25 MB
}
SHAPES = {"circle", "square", "heart", "triangle"}

UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
(UPLOAD_DIR / "avatars").mkdir(parents=True, exist_ok=True)
STICKERS_DIR.mkdir(parents=True, exist_ok=True)


class _Cursor:
    """Thin wrapper so conn.execute(...).fetchone() works like sqlite3."""

    def __init__(self, cur):
        self._cur = cur

    def execute(self, sql, params=None):
        self._cur.execute(sql, params if params is not None else ())
        return self

    def fetchone(self):
        return self._cur.fetchone()

    def fetchall(self):
        return self._cur.fetchall()

    def __getattr__(self, name):
        return getattr(self._cur, name)


@contextmanager
def db():
    conn = psycopg2.connect(DATABASE_URL)
    try:
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            yield _Cursor(cur)
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db():
    with db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                username TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                avatar_url TEXT,
                created_at BIGINT NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower
                ON users (LOWER(username));
            CREATE TABLE IF NOT EXISTS conversations (
                id TEXT PRIMARY KEY,
                type TEXT NOT NULL CHECK (type IN ('general','dm')),
                created_at BIGINT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS members (
                conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                PRIMARY KEY (conversation_id, user_id)
            );
            CREATE TABLE IF NOT EXISTS messages (
                id BIGSERIAL PRIMARY KEY,
                conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                text TEXT NOT NULL DEFAULT '',
                kind TEXT NOT NULL DEFAULT 'text',
                media_url TEXT,
                shape TEXT,
                file_name TEXT,
                file_size BIGINT,
                created_at BIGINT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
            """
        )
        # lightweight migrations for columns added after the first release
        for stmt in [
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'text'",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS media_url TEXT",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS shape TEXT",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_name TEXT",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_size BIGINT",
        ]:
            conn.execute(stmt)
        # ensure the single general conversation exists
        conn.execute(
            "INSERT INTO conversations (id, type, created_at) VALUES ('general','general',%s) "
            "ON CONFLICT (id) DO NOTHING",
            (int(time.time()),),
        )


# ---------- password hashing (PBKDF2-HMAC-SHA256, stdlib only) ----------

def hash_password(password: str) -> str:
    salt = uuid.uuid4().hex
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 200_000)
    return f"pbkdf2${salt}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt, hexhash = stored.split("$")
        dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), 200_000)
        return hmac.compare_digest(dk.hex(), hexhash)
    except Exception:
        return False


# ---------- JWT ----------

def make_token(user_id: int) -> str:
    return jwt.encode({"sub": str(user_id), "exp": int(time.time()) + TOKEN_TTL}, JWT_SECRET, algorithm=JWT_ALG)


def get_current_user(authorization: str = Header(default="")) -> int:
    if not authorization.startswith("Bearer "):
        raise HTTPException(401, "Missing token")
    try:
        payload = jwt.decode(authorization[7:], JWT_SECRET, algorithms=[JWT_ALG])
        return int(payload["sub"])
    except Exception:
        raise HTTPException(401, "Invalid token")


# ---------- websocket manager ----------

class ConnectionManager:
    def __init__(self):
        self.connections: dict[int, set[WebSocket]] = {}

    async def connect(self, ws: WebSocket, user_id: int):
        await ws.accept()
        self.connections.setdefault(user_id, set()).add(ws)
        await self.broadcast_presence()

    def disconnect(self, ws: WebSocket, user_id: int):
        conns = self.connections.get(user_id)
        if conns:
            conns.discard(ws)
            if not conns:
                del self.connections[user_id]

    def online_ids(self) -> list[int]:
        return list(self.connections.keys())

    async def send_to_user(self, user_id: int, data: dict):
        dead = []
        for ws in list(self.connections.get(user_id, ())):
            try:
                await ws.send_json(data)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.connections.get(user_id, set()).discard(ws)

    async def broadcast(self, data: dict, exclude_user: int | None = None):
        for uid in list(self.connections.keys()):
            if uid != exclude_user:
                await self.send_to_user(uid, data)

    async def broadcast_presence(self):
        await self.broadcast({"type": "presence", "online": self.online_ids()})

    async def broadcast_new_message(self, conv_id: str, message: dict, sender_id: int):
        with db() as conn:
            rows = conn.execute(
                "SELECT user_id FROM members WHERE conversation_id=%s", (conv_id,)
            ).fetchall()
        member_ids = {r["user_id"] for r in rows}
        if conv_id == "general":
            member_ids = set(self.connections.keys())
        payload = {"type": "message", "conv_id": conv_id, "message": message}
        for uid in member_ids:
            await self.send_to_user(uid, payload)


manager = ConnectionManager()
app = FastAPI(title="Realtime Messenger")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------- schemas ----------

class RegisterIn(BaseModel):
    username: str
    password: str


class LoginIn(BaseModel):
    username: str
    password: str


class NewDMIn(BaseModel):
    username: str


# ---------- helpers ----------

def public_user(row) -> dict:
    return {
        "id": row["id"],
        "username": row["username"],
        "avatar_url": row.get("avatar_url"),
    }


def is_member(conn, conv_id: str, user_id: int) -> bool:
    if conv_id == "general":
        return True
    return conn.execute(
        "SELECT 1 FROM members WHERE conversation_id=%s AND user_id=%s", (conv_id, user_id)
    ).fetchone() is not None


def conv_other_user(conn, conv_id: str, me_id: int) -> dict | None:
    row = conn.execute(
        """SELECT u.id, u.username, u.avatar_url FROM members m JOIN users u ON u.id=m.user_id
           WHERE m.conversation_id=%s AND m.user_id!=%s""",
        (conv_id, me_id),
    ).fetchone()
    return dict(row) if row else None


def find_user_by_name(conn, username: str):
    return conn.execute(
        "SELECT * FROM users WHERE LOWER(username)=LOWER(%s)", (username,)
    ).fetchone()


# ---------- auth routes ----------

@app.post("/api/register")
def register(body: RegisterIn):
    username = body.username.strip()
    if not USERNAME_RE.match(username):
        raise HTTPException(400, "Username must be 3-20 chars: letters, digits, underscore")
    if len(body.password) < 4:
        raise HTTPException(400, "Password must be at least 4 characters")
    with db() as conn:
        if find_user_by_name(conn, username):
            raise HTTPException(409, "Username already taken")
        row = conn.execute(
            "INSERT INTO users (username, password_hash, created_at) VALUES (%s,%s,%s) RETURNING *",
            (username, hash_password(body.password), int(time.time())),
        ).fetchone()
        uid = row["id"]
        conn.execute(
            "INSERT INTO members (conversation_id, user_id) VALUES ('general', %s) ON CONFLICT DO NOTHING",
            (uid,),
        )
    return {"token": make_token(uid), "user": public_user(row)}


@app.post("/api/login")
def login(body: LoginIn):
    with db() as conn:
        row = find_user_by_name(conn, body.username.strip())
        if not row or not verify_password(body.password, row["password_hash"]):
            raise HTTPException(401, "Invalid username or password")
        conn.execute(
            "INSERT INTO members (conversation_id, user_id) VALUES ('general', %s) ON CONFLICT DO NOTHING",
            (row["id"],),
        )
    return {"token": make_token(row["id"]), "user": public_user(row)}


@app.get("/api/me")
def me(user_id: int = Depends(get_current_user)):
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=%s", (user_id,)).fetchone()
    if not row:
        raise HTTPException(404, "User not found")
    return public_user(row)


@app.get("/api/users/search")
def search_users(q: str = Query(min_length=1), user_id: int = Depends(get_current_user)):
    with db() as conn:
        rows = conn.execute(
            "SELECT id, username, avatar_url FROM users WHERE username ILIKE %s AND id != %s LIMIT 10",
            (f"%{q}%", user_id),
        ).fetchall()
    return [public_user(r) for r in rows]


# ---------- uploads & stickers ----------

async def save_upload(file: UploadFile, kind: str) -> tuple[str, str]:
    """Returns (public_url, stored_filename)."""
    subdir, allowed_ext, max_bytes = UPLOAD_KINDS[kind]
    ext = Path(file.filename or "").suffix.lower()
    if ext not in allowed_ext:
        raise HTTPException(400, f"File type {ext or '?'} is not allowed for {kind}")
    data = await file.read()
    if len(data) > max_bytes:
        raise HTTPException(400, f"File is too large (max {max_bytes // (1024*1024)} MB)")
    if not data:
        raise HTTPException(400, "Empty file")
    target_dir = UPLOAD_DIR / subdir
    target_dir.mkdir(parents=True, exist_ok=True)
    if kind == "file":
        # keep the original name for friendly downloads: <uuid>__<name>
        safe = re.sub(r"[^\w.\-() ]+", "_", Path(file.filename or "file").name)[:120]
        filename = f"{uuid.uuid4().hex}__{safe}"
    else:
        filename = f"{uuid.uuid4().hex}{ext}"
    (target_dir / filename).write_bytes(data)
    return f"/uploads/{subdir}/{filename}", filename


@app.post("/api/upload")
async def upload_file(kind: str = Query(default="image"), file: UploadFile = File(...),
                      user_id: int = Depends(get_current_user)):
    if kind not in UPLOAD_KINDS:
        raise HTTPException(400, "Invalid upload kind")
    url, _ = await save_upload(file, kind)
    return {"url": url}


@app.post("/api/me/avatar")
async def set_avatar(file: UploadFile = File(...), user_id: int = Depends(get_current_user)):
    data = await file.read()
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_IMAGE_EXT:
        raise HTTPException(400, "Only PNG, JPG, WEBP or GIF images are allowed")
    if len(data) > MAX_UPLOAD_BYTES or not data:
        raise HTTPException(400, "Invalid file")
    target_dir = UPLOAD_DIR / "avatars"
    target_dir.mkdir(parents=True, exist_ok=True)
    filename = f"{uuid.uuid4().hex}{ext}"
    (target_dir / filename).write_bytes(data)
    url = f"/uploads/avatars/{filename}"
    with db() as conn:
        conn.execute("UPDATE users SET avatar_url=%s WHERE id=%s", (url, user_id))
        row = conn.execute("SELECT * FROM users WHERE id=%s", (user_id,)).fetchone()
    return {"user": public_user(row)}


@app.get("/api/users/{user_id}")
def get_user_profile(user_id: int, me: int = Depends(get_current_user)):
    with db() as conn:
        row = conn.execute("SELECT id, username, avatar_url FROM users WHERE id=%s", (user_id,)).fetchone()
    if not row:
        raise HTTPException(404, "User not found")
    return {**public_user(row), "is_self": user_id == me}


@app.get("/api/download")
def download_file(u: str = Query(...), token: str = ""):
    """Download a file from /uploads/files/ with Content-Disposition.
    Accepts the JWT either via Authorization header or ?token= (for <a> links)."""
    try:
        jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
    except Exception:
        raise HTTPException(401, "Invalid token")
    prefix = "/uploads/files/"
    if not u.startswith(prefix):
        raise HTTPException(400, "Only files from the files storage can be downloaded here")
    name = u[len(prefix):]
    if "/" in name or "\\" in name or ".." in name:
        raise HTTPException(400, "Invalid filename")
    path = UPLOAD_DIR / "files" / name
    if not path.is_file():
        raise HTTPException(404, "File not found")
    # stored names look like <uuid>__<original_name>; restore the original for download
    download_name = name.split("__", 1)[1] if "__" in name else name
    return FileResponse(path, filename=download_name)


@app.get("/api/stickers")
def list_stickers():
    exts = ALLOWED_IMAGE_EXT
    files = sorted(
        p.name for p in STICKERS_DIR.iterdir()
        if p.is_file() and p.suffix.lower() in exts
    )
    return [{"name": n, "url": f"/stickers/{n}"} for n in files]


# ---------- conversations ----------

def find_or_create_dm(conn, me_id: int, other_id: int) -> str:
    rows = conn.execute(
        """SELECT c.id FROM conversations c
           JOIN members m1 ON m1.conversation_id=c.id AND m1.user_id=%s
           JOIN members m2 ON m2.conversation_id=c.id AND m2.user_id=%s
           WHERE c.type='dm'""",
        (me_id, other_id),
    ).fetchall()
    if rows:
        return rows[0]["id"]
    cid = uuid.uuid4().hex[:16]
    conn.execute(
        "INSERT INTO conversations (id, type, created_at) VALUES (%s,'dm',%s)",
        (cid, int(time.time())),
    )
    conn.execute(
        "INSERT INTO members (conversation_id, user_id) VALUES (%s,%s) ON CONFLICT DO NOTHING",
        (cid, me_id),
    )
    conn.execute(
        "INSERT INTO members (conversation_id, user_id) VALUES (%s,%s) ON CONFLICT DO NOTHING",
        (cid, other_id),
    )
    return cid


@app.get("/api/conversations")
def list_conversations(user_id: int = Depends(get_current_user)):
    with db() as conn:
        rows = conn.execute(
            """SELECT c.id, c.type FROM conversations c
               WHERE c.type='general'
                  OR EXISTS (SELECT 1 FROM members m
                             WHERE m.conversation_id=c.id AND m.user_id=%s)
               ORDER BY c.type""",
            (user_id,),
        ).fetchall()
        result = []
        for r in rows:
            if r["type"] == "general":
                last = conn.execute(
                    "SELECT text, kind, created_at FROM messages WHERE conversation_id='general' ORDER BY id DESC LIMIT 1"
                ).fetchone()
                result.append({
                    "id": "general",
                    "type": "general",
                    "title": "General chat",
                    "other": None,
                    "last_message": dict(last) if last else None,
                })
            else:
                other = conv_other_user(conn, r["id"], user_id)
                last = conn.execute(
                    "SELECT text, kind, file_name, created_at FROM messages WHERE conversation_id=%s ORDER BY id DESC LIMIT 1",
                    (r["id"],),
                ).fetchone()
                result.append({
                    "id": r["id"],
                    "type": "dm",
                    "title": other["username"] if other else "?",
                    "other": other,
                    "last_message": dict(last) if last else None,
                })
        # sort: most recent activity first
        result.sort(key=lambda c: (c["last_message"] or {}).get("created_at", 0), reverse=True)
    return result


@app.post("/api/conversations/dm")
def open_dm(body: NewDMIn, user_id: int = Depends(get_current_user)):
    with db() as conn:
        other = find_user_by_name(conn, body.username.strip())
        if not other or other["id"] == user_id:
            raise HTTPException(404, "User not found")
        cid = find_or_create_dm(conn, user_id, other["id"])
    return {"id": cid}


@app.get("/api/conversations/{conv_id}/messages")
def get_messages(conv_id: str, before: int = Query(default=0), limit: int = Query(default=50, le=100),
                 user_id: int = Depends(get_current_user)):
    with db() as conn:
        if not is_member(conn, conv_id, user_id):
            raise HTTPException(403, "Not a member")
        msg_cols = "m.id, m.text, m.kind, m.media_url, m.shape, m.file_name, m.file_size, m.created_at, m.sender_id, u.username AS sender, u.avatar_url AS sender_avatar"
        if before:
            rows = conn.execute(
                f"""SELECT {msg_cols}
                   FROM messages m JOIN users u ON u.id=m.sender_id
                   WHERE m.conversation_id=%s AND m.id < %s
                   ORDER BY m.id DESC LIMIT %s""",
                (conv_id, before, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                f"""SELECT {msg_cols}
                   FROM messages m JOIN users u ON u.id=m.sender_id
                   WHERE m.conversation_id=%s
                   ORDER BY m.id DESC LIMIT %s""",
                (conv_id, limit),
            ).fetchall()
    msgs = [dict(r) for r in rows]
    msgs.reverse()
    return msgs


# ---------- websocket ----------

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket, token: str = ""):
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
        user_id = int(payload["sub"])
    except Exception:
        await ws.close(code=4401)
        return
    await manager.connect(ws, user_id)
    await manager.send_to_user(user_id, {"type": "presence", "online": manager.online_ids()})
    try:
        while True:
            data = await ws.receive_json()
            mtype = data.get("type")
            if mtype != "send":
                continue
            conv_id = data.get("conv_id")
            if not conv_id:
                continue
            kind = data.get("kind") or "text"
            if kind not in ("text", "image", "sticker", "voice", "video", "file"):
                continue
            text = (data.get("text") or "").strip()
            media = (data.get("media") or "").strip()
            shape = data.get("shape") if data.get("shape") in SHAPES else None
            file_name = (data.get("file_name") or "").strip()[:200] or None
            try:
                file_size = int(data.get("file_size") or 0) or None
            except (TypeError, ValueError):
                file_size = None
            if kind == "text":
                if not text or len(text) > 2000:
                    continue
                media = None
                shape = file_name = file_size = None
            elif kind == "sticker":
                if not media.startswith("/stickers/") or len(media) > 300:
                    continue
                text = ""
                shape = file_name = file_size = None
            else:
                expected = {"image": "/uploads/images/", "voice": "/uploads/voice/",
                            "video": "/uploads/videos/", "file": "/uploads/files/"}[kind]
                if not media.startswith(expected) or len(media) > 400:
                    continue
                text = ""
                if kind != "video":
                    shape = None
            with db() as conn:
                if not is_member(conn, conv_id, user_id):
                    continue
                row = conn.execute(
                    """INSERT INTO messages (conversation_id, sender_id, text, kind, media_url,
                                             shape, file_name, file_size, created_at)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                       RETURNING id""",
                    (conv_id, user_id, text, kind, media, shape, file_name, file_size, int(time.time())),
                ).fetchone()
                msg_id = row["id"]
                full = conn.execute(
                    """SELECT m.id, m.text, m.kind, m.media_url, m.shape, m.file_name, m.file_size,
                              m.created_at, m.sender_id, u.username AS sender, u.avatar_url AS sender_avatar
                       FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.id=%s""",
                    (msg_id,),
                ).fetchone()
            await manager.broadcast_new_message(conv_id, dict(full), user_id)
    except WebSocketDisconnect:
        pass
    finally:
        manager.disconnect(ws, user_id)
        await manager.broadcast_presence()


# ---------- static files & frontend ----------

app.mount("/uploads", StaticFiles(directory=UPLOAD_DIR), name="uploads")
app.mount("/stickers", StaticFiles(directory=STICKERS_DIR), name="stickers")

if STATIC_DIR.exists():
    app.mount("/assets", StaticFiles(directory=STATIC_DIR / "assets"), name="assets")

    @app.get("/{full_path:path}")
    def spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(404, "Not found")
        candidate = STATIC_DIR / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(STATIC_DIR / "index.html")


@app.on_event("startup")
def startup():
    init_db()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=int(os.environ.get("PORT", 8000)), reload=False)
