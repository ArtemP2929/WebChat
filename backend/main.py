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
CONV_TYPES = ("general", "dm", "group", "saved")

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
                display_name TEXT,
                bio TEXT,
                avatar_url TEXT,
                created_at BIGINT NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower
                ON users (LOWER(username));

            CREATE TABLE IF NOT EXISTS sessions (
                token_id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at BIGINT NOT NULL,
                last_seen_at BIGINT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

            CREATE TABLE IF NOT EXISTS conversations (
                id TEXT PRIMARY KEY,
                type TEXT NOT NULL,
                title TEXT,
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at BIGINT NOT NULL
            );
            ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_type_check;
            ALTER TABLE conversations
                ADD CONSTRAINT conversations_type_check
                CHECK (type IN ('general','dm','group','saved'));

            CREATE TABLE IF NOT EXISTS members (
                conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                last_read_id BIGINT NOT NULL DEFAULT 0,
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
                reply_to_id BIGINT REFERENCES messages(id) ON DELETE SET NULL,
                edited BOOLEAN NOT NULL DEFAULT FALSE,
                pinned BOOLEAN NOT NULL DEFAULT FALSE,
                forwarded_from TEXT,
                created_at BIGINT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);

            CREATE TABLE IF NOT EXISTS reactions (
                message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                emoji TEXT NOT NULL,
                created_at BIGINT NOT NULL,
                PRIMARY KEY (message_id, user_id, emoji)
            );

            CREATE TABLE IF NOT EXISTS message_deletions (
                message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                PRIMARY KEY (message_id, user_id)
            );
            """
        )
        for stmt in [
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name TEXT",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_id BIGINT",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited BOOLEAN NOT NULL DEFAULT FALSE",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS forwarded_from TEXT",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS shape TEXT",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_name TEXT",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_size BIGINT",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'text'",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS media_url TEXT",
            "ALTER TABLE members ADD COLUMN IF NOT EXISTS last_read_id BIGINT NOT NULL DEFAULT 0",
        ]:
            conn.execute(stmt)
        # Indexes that depend on possibly-new columns must be created AFTER
        # all ALTER TABLE ... ADD COLUMN IF NOT EXISTS statements above.
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_messages_pinned "
            "ON messages(conversation_id) WHERE pinned"
        )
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


# ---------- JWT + DB-backed sessions ----------

def make_token(user_id: int) -> str:
    jti = uuid.uuid4().hex
    now = int(time.time())
    with db() as conn:
        conn.execute(
            "INSERT INTO sessions (token_id, user_id, created_at, last_seen_at) VALUES (%s,%s,%s,%s)",
            (jti, user_id, now, now),
        )
    return jwt.encode({"sub": str(user_id), "jti": jti, "exp": now + TOKEN_TTL},
                      JWT_SECRET, algorithm=JWT_ALG)


def _decode_token(token: str):
    payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
    return int(payload["sub"]), payload.get("jti")


def get_current_user(authorization: str = Header(default="")) -> int:
    if not authorization.startswith("Bearer "):
        raise HTTPException(401, "Missing token")
    try:
        user_id, jti = _decode_token(authorization[7:])
    except Exception:
        raise HTTPException(401, "Invalid token")
    if not jti:
        raise HTTPException(401, "Invalid token")
    with db() as conn:
        row = conn.execute(
            "SELECT user_id FROM sessions WHERE token_id=%s", (jti,)
        ).fetchone()
        if not row or row["user_id"] != user_id:
            raise HTTPException(401, "Session expired")
        conn.execute("UPDATE sessions SET last_seen_at=%s WHERE token_id=%s",
                     (int(time.time()), jti))
    return user_id


def ws_user_id(token: str) -> int | None:
    try:
        user_id, jti = _decode_token(token)
        if not jti:
            return None
        with db() as conn:
            row = conn.execute(
                "SELECT user_id FROM sessions WHERE token_id=%s", (jti,)
            ).fetchone()
            if not row or row["user_id"] != user_id:
                return None
        return user_id
    except Exception:
        return None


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

    async def conv_member_ids(self, conv_id: str) -> set[int]:
        if conv_id == "general":
            with db() as conn:
                rows = conn.execute("SELECT user_id FROM members WHERE conversation_id='general'").fetchall()
            return {r["user_id"] for r in rows} | set(self.connections.keys())
        if conv_id.startswith("saved:"):
            try:
                return {int(conv_id.split(":", 1)[1])}
            except ValueError:
                return set()
        with db() as conn:
            rows = conn.execute(
                "SELECT user_id FROM members WHERE conversation_id=%s", (conv_id,)
            ).fetchall()
        return {r["user_id"] for r in rows}

    async def broadcast_to_conv(self, conv_id: str, data: dict, sender_id: int | None = None):
        member_ids = await self.conv_member_ids(conv_id)
        for uid in member_ids:
            if uid != sender_id or sender_id is None:
                await self.send_to_user(uid, data)

    async def broadcast_new_message(self, conv_id: str, message: dict, sender_id: int):
        # sender also gets the echo (dedup by id on client); others get delivery
        member_ids = await self.conv_member_ids(conv_id)
        payload = {"type": "message", "conv_id": conv_id, "message": message}
        for uid in member_ids:
            await self.send_to_user(uid, payload)


manager = ConnectionManager()
app = FastAPI(title="WebChat")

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
    display_name: str | None = None


class LoginIn(BaseModel):
    username: str
    password: str


class UpdateMeIn(BaseModel):
    display_name: str | None = None
    bio: str | None = None
    username: str | None = None


class NewDMIn(BaseModel):
    username: str


class NewGroupIn(BaseModel):
    title: str
    member_ids: list[int] = []


class ReactIn(BaseModel):
    emoji: str


class EditIn(BaseModel):
    text: str


class ForwardIn(BaseModel):
    conv_id: str


class PinIn(BaseModel):
    pinned: bool = True


# ---------- helpers ----------

def display_name(row) -> str:
    return row.get("display_name") or row["username"]


def public_user(row) -> dict:
    return {
        "id": row["id"],
        "username": row["username"],
        "display_name": display_name(row),
        "bio": row.get("bio"),
        "avatar_url": row.get("avatar_url"),
    }


def ensure_conv_row(conn, conv_id: str):
    """Saved Messages is virtual in the API but needs a real row for the messages FK."""
    if conv_id.startswith("saved:"):
        conn.execute(
            "INSERT INTO conversations (id, type, created_at) VALUES (%s,'saved',%s) ON CONFLICT DO NOTHING",
            (conv_id, int(time.time())),
        )


def saved_conv_id(user_id: int) -> str:
    return f"saved:{user_id}"


def is_member(conn, conv_id: str, user_id: int) -> bool:
    if conv_id == "general":
        return True
    if conv_id == saved_conv_id(user_id):
        return True
    return conn.execute(
        "SELECT 1 FROM members WHERE conversation_id=%s AND user_id=%s", (conv_id, user_id)
    ).fetchone() is not None


def conv_type(conn, conv_id: str) -> str | None:
    if conv_id == "general":
        return "general"
    if conv_id.startswith("saved:"):
        return "saved"
    row = conn.execute("SELECT type FROM conversations WHERE id=%s", (conv_id,)).fetchone()
    return row["type"] if row else None


def conv_other_user(conn, conv_id: str, me_id: int) -> dict | None:
    row = conn.execute(
        """SELECT u.id, u.username, u.display_name, u.bio, u.avatar_url FROM members m
           JOIN users u ON u.id=m.user_id
           WHERE m.conversation_id=%s AND m.user_id!=%s""",
        (conv_id, me_id),
    ).fetchone()
    return dict(row) if row else None


def find_user_by_name(conn, username: str):
    return conn.execute(
        "SELECT * FROM users WHERE LOWER(username)=LOWER(%s)", (username,)
    ).fetchone()


def message_dict(conn, msg_id: int) -> dict | None:
    row = conn.execute(
        """SELECT m.id, m.conversation_id, m.sender_id, m.text, m.kind, m.media_url, m.shape,
                  m.file_name, m.file_size, m.reply_to_id, m.edited, m.pinned, m.forwarded_from,
                  m.created_at,
                  u.username AS sender_username, u.display_name AS sender_display,
                  u.avatar_url AS sender_avatar
           FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.id=%s""",
        (msg_id,),
    ).fetchone()
    if not row:
        return None
    msg = dict(row)
    # reply preview
    if msg.get("reply_to_id"):
        r = conn.execute(
            """SELECT m.id, m.text, m.kind, u.username AS sender_username, u.display_name AS sender_display
               FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.id=%s""",
            (msg["reply_to_id"],),
        ).fetchone()
        msg["reply_to"] = dict(r) if r else None
    # reactions grouped by emoji
    reacts = conn.execute(
        """SELECT emoji, array_agg(user_id) AS user_ids, COUNT(*) AS cnt
           FROM reactions WHERE message_id=%s GROUP BY emoji""",
        (msg_id,),
    ).fetchall()
    msg["reactions"] = [
        {"emoji": r["emoji"], "count": r["cnt"], "user_ids": list(r["user_ids"] or [])}
        for r in reacts
    ]
    return msg


MSG_SELECT = """SELECT m.id, m.conversation_id, m.sender_id, m.text, m.kind, m.media_url, m.shape,
       m.file_name, m.file_size, m.reply_to_id, m.edited, m.pinned, m.forwarded_from, m.created_at,
       u.username AS sender_username, u.display_name AS sender_display, u.avatar_url AS sender_avatar
FROM messages m JOIN users u ON u.id=m.sender_id"""


def messages_page(conn, conv_id: str, me_id: int, before: int, limit: int, q: str | None):
    conds = ["m.conversation_id=%s",
             "NOT EXISTS (SELECT 1 FROM message_deletions d WHERE d.message_id=m.id AND d.user_id=%s)"]
    params: list = [conv_id, me_id]
    if before:
        conds.append("m.id < %s")
        params.append(before)
    if q:
        conds.append("m.text ILIKE %s")
        params.append(f"%{q}%")
    params.append(limit)
    rows = conn.execute(
        f"{MSG_SELECT} WHERE {' AND '.join(conds)} ORDER BY m.id DESC LIMIT %s",
        params,
    ).fetchall()
    msgs = [dict(r) for r in rows]
    msgs.reverse()
    out = []
    for m in msgs:
        full = message_dict(conn, m["id"])
        out.append(full)
    return out


async def emit_msg_update(conn_id: str, msg: dict, sender: int):
    await manager.broadcast_to_conv(
        conn_id, {"type": "msg_update", "conv_id": conn_id, "message": msg}, sender_id=None
    )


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
            """INSERT INTO users (username, password_hash, display_name, created_at)
               VALUES (%s,%s,%s,%s) RETURNING *""",
            (username, hash_password(body.password),
             (body.display_name or username).strip()[:64] or username, int(time.time())),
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


@app.post("/api/logout")
def logout(authorization: str = Header(default="")):
    if authorization.startswith("Bearer "):
        try:
            _, jti = _decode_token(authorization[7:])
            with db() as conn:
                conn.execute("DELETE FROM sessions WHERE token_id=%s", (jti,))
        except Exception:
            pass
    return {"ok": True}


@app.get("/api/me")
def me(user_id: int = Depends(get_current_user)):
    with db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id=%s", (user_id,)).fetchone()
    if not row:
        raise HTTPException(404, "User not found")
    return public_user(row)


@app.patch("/api/me")
def update_me(body: UpdateMeIn, user_id: int = Depends(get_current_user)):
    with db() as conn:
        if body.username is not None:
            new_name = body.username.strip()
            if not USERNAME_RE.match(new_name):
                raise HTTPException(400, "Username must be 3-20 chars: letters, digits, underscore")
            other = find_user_by_name(conn, new_name)
            if other and other["id"] != user_id:
                raise HTTPException(409, "Username already taken")
            conn.execute("UPDATE users SET username=%s WHERE id=%s", (new_name, user_id))
        if body.display_name is not None:
            conn.execute("UPDATE users SET display_name=%s WHERE id=%s",
                         (body.display_name.strip()[:64] or None, user_id))
        if body.bio is not None:
            conn.execute("UPDATE users SET bio=%s WHERE id=%s",
                         (body.bio.strip()[:200] or None, user_id))
        row = conn.execute("SELECT * FROM users WHERE id=%s", (user_id,)).fetchone()
    return public_user(row)


@app.get("/api/users/search")
def search_users(q: str = Query(min_length=1), user_id: int = Depends(get_current_user)):
    with db() as conn:
        rows = conn.execute(
            """SELECT id, username, display_name, bio, avatar_url FROM users
               WHERE (username ILIKE %s OR display_name ILIKE %s) AND id != %s LIMIT 10""",
            (f"%{q}%", f"%{q}%", user_id),
        ).fetchall()
    return [public_user(r) for r in rows]


@app.get("/api/users")
def list_users(user_id: int = Depends(get_current_user)):
    with db() as conn:
        rows = conn.execute(
            "SELECT id, username, display_name, bio, avatar_url FROM users ORDER BY username LIMIT 200"
        ).fetchall()
    return [public_user(r) | {"is_self": r["id"] == user_id} for r in rows]


@app.delete("/api/me/avatar")
def remove_avatar(user_id: int = Depends(get_current_user)):
    with db() as conn:
        conn.execute("UPDATE users SET avatar_url=NULL WHERE id=%s", (user_id,))
        row = conn.execute("SELECT * FROM users WHERE id=%s", (user_id,)).fetchone()
    return {"user": public_user(row)}


# ---------- uploads & stickers ----------

async def save_upload(file: UploadFile, kind: str) -> str:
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
        safe = re.sub(r"[^\w.\-() ]+", "_", Path(file.filename or "file").name)[:120]
        filename = f"{uuid.uuid4().hex}__{safe}"
    else:
        filename = f"{uuid.uuid4().hex}{ext}"
    (target_dir / filename).write_bytes(data)
    return f"/uploads/{subdir}/{filename}"


@app.post("/api/upload")
async def upload_file(kind: str = Query(default="image"), file: UploadFile = File(...),
                      user_id: int = Depends(get_current_user)):
    if kind not in UPLOAD_KINDS:
        raise HTTPException(400, "Invalid upload kind")
    return {"url": await save_upload(file, kind)}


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
        row = conn.execute(
            "SELECT id, username, display_name, bio, avatar_url FROM users WHERE id=%s",
            (user_id,),
        ).fetchone()
    if not row:
        raise HTTPException(404, "User not found")
    return {**public_user(row), "is_self": user_id == me}


@app.get("/api/download")
def download_file(u: str = Query(...), token: str = ""):
    try:
        _decode_token(token)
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
    download_name = name.split("__", 1)[1] if "__" in name else name
    return FileResponse(path, filename=download_name)


@app.get("/api/stickers")
def list_stickers():
    files = sorted(
        p.name for p in STICKERS_DIR.iterdir()
        if p.is_file() and p.suffix.lower() in ALLOWED_IMAGE_EXT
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
    conn.execute("INSERT INTO members (conversation_id, user_id) VALUES (%s,%s) ON CONFLICT DO NOTHING", (cid, me_id))
    conn.execute("INSERT INTO members (conversation_id, user_id) VALUES (%s,%s) ON CONFLICT DO NOTHING", (cid, other_id))
    return cid


@app.get("/api/conversations")
def list_conversations(user_id: int = Depends(get_current_user)):
    with db() as conn:
        rows = conn.execute(
            """SELECT c.id, c.type, c.title FROM conversations c
               WHERE c.type='general'
                  OR c.type='saved'
                  OR EXISTS (SELECT 1 FROM members m
                             WHERE m.conversation_id=c.id AND m.user_id=%s)
               ORDER BY c.type""",
            (user_id,),
        ).fetchall()
        # drop real 'saved' rows from conversations table if any (we use virtual saved:{uid})
        result = []
        for r in rows:
            if r["type"] == "saved":
                continue
            conv_id = r["id"]
            # unread count + peer read marker
            my_read = conn.execute(
                "SELECT last_read_id FROM members WHERE conversation_id=%s AND user_id=%s",
                (conv_id, user_id),
            ).fetchone()
            my_read_id = my_read["last_read_id"] if my_read else 0
            unread = conn.execute(
                """SELECT COUNT(*) AS c FROM messages m
                   WHERE m.conversation_id=%s AND m.sender_id!=%s AND m.id>%s
                     AND NOT EXISTS (SELECT 1 FROM message_deletions d
                                     WHERE d.message_id=m.id AND d.user_id=%s)""",
                (conv_id, user_id, my_read_id, user_id),
            ).fetchone()["c"]
            peer_read = conn.execute(
                """SELECT COALESCE(MAX(last_read_id),0) AS r FROM members
                   WHERE conversation_id=%s AND user_id!=%s""",
                (conv_id, user_id),
            ).fetchone()["r"]
            last = conn.execute(
                """SELECT m.text, m.kind, m.file_name, m.created_at, m.sender_id,
                          u.username AS sender_username, u.display_name AS sender_display
                   FROM messages m JOIN users u ON u.id=m.sender_id
                   WHERE m.conversation_id=%s
                     AND NOT EXISTS (SELECT 1 FROM message_deletions d
                                     WHERE d.message_id=m.id AND d.user_id=%s)
                   ORDER BY m.id DESC LIMIT 1""",
                (conv_id, user_id),
            ).fetchone()
            entry = {
                "id": conv_id,
                "type": r["type"],
                "title": r["title"],
                "unread": unread,
                "peer_read_id": peer_read,
                "my_read_id": my_read_id,
                "last_message": dict(last) if last else None,
            }
            if r["type"] == "dm":
                entry["other"] = conv_other_user(conn, conv_id, user_id)
                entry["title"] = entry["other"]["display_name"] if entry["other"] else "?"
                entry["peer_online"] = entry["other"]["id"] in manager.online_ids()
            elif r["type"] == "group":
                members = conn.execute(
                    """SELECT u.id, u.username, u.display_name, u.avatar_url FROM members m
                       JOIN users u ON u.id=m.user_id WHERE m.conversation_id=%s""",
                    (conv_id,),
                ).fetchall()
                entry["members"] = [dict(x) for x in members]
            elif r["type"] == "general":
                entry["title"] = "General chat"
                entry["other"] = None
            result.append(entry)
        # Saved Messages virtual conversation
        saved_id = saved_conv_id(user_id)
        last = conn.execute(
            """SELECT m.text, m.kind, m.file_name, m.created_at, m.sender_id,
                      u.username AS sender_username, u.display_name AS sender_display
               FROM messages m JOIN users u ON u.id=m.sender_id
               WHERE m.conversation_id=%s ORDER BY m.id DESC LIMIT 1""",
            (saved_id,),
        ).fetchone()
        result.insert(0, {
            "id": saved_id,
            "type": "saved",
            "title": "Saved Messages",
            "unread": 0,
            "peer_read_id": 0,
            "my_read_id": 0,
            "last_message": dict(last) if last else None,
            "other": {"id": user_id, "username": "", "display_name": "Saved Messages",
                      "bio": None, "avatar_url": None},
        })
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


@app.post("/api/conversations/group")
def create_group(body: NewGroupIn, user_id: int = Depends(get_current_user)):
    title = body.title.strip()[:64]
    if not title:
        raise HTTPException(400, "Group title is required")
    member_ids = [int(x) for x in body.member_ids if int(x) != user_id][:50]
    with db() as conn:
        cid = uuid.uuid4().hex[:16]
        conn.execute(
            "INSERT INTO conversations (id, type, title, created_by, created_at) VALUES (%s,'group',%s,%s,%s)",
            (cid, title, user_id, int(time.time())),
        )
        conn.execute(
            "INSERT INTO members (conversation_id, user_id) VALUES (%s,%s) ON CONFLICT DO NOTHING",
            (cid, user_id),
        )
        for mid in member_ids:
            exists = conn.execute("SELECT 1 FROM users WHERE id=%s", (mid,)).fetchone()
            if exists:
                conn.execute(
                    "INSERT INTO members (conversation_id, user_id) VALUES (%s,%s) ON CONFLICT DO NOTHING",
                    (cid, mid),
                )
    return {"id": cid}


@app.get("/api/conversations/{conv_id}/messages")
def get_messages(conv_id: str, before: int = Query(default=0), limit: int = Query(default=50, le=100),
                 q: str | None = Query(default=None), user_id: int = Depends(get_current_user)):
    with db() as conn:
        if not is_member(conn, conv_id, user_id):
            raise HTTPException(403, "Not a member")
        return messages_page(conn, conv_id, user_id, before, limit, q)


@app.post("/api/conversations/{conv_id}/read")
async def mark_read(conv_id: str, user_id: int = Depends(get_current_user)):
    with db() as conn:
        if conv_id.startswith("saved:"):
            return {"ok": True}
        if not is_member(conn, conv_id, user_id):
            raise HTTPException(403, "Not a member")
        max_id = conn.execute(
            "SELECT COALESCE(MAX(id),0) AS m FROM messages WHERE conversation_id=%s",
            (conv_id,),
        ).fetchone()["m"]
        if conv_id == "general" or conv_type(conn, conv_id):
            conn.execute(
                """INSERT INTO members (conversation_id, user_id, last_read_id)
                   VALUES (%s,%s,%s)
                   ON CONFLICT (conversation_id, user_id)
                   DO UPDATE SET last_read_id=GREATEST(members.last_read_id, EXCLUDED.last_read_id)""",
                (conv_id, user_id, max_id),
            )
    await manager.broadcast_to_conv(
        conv_id, {"type": "read", "conv_id": conv_id, "user_id": user_id, "up_to": max_id},
        sender_id=None,
    )
    return {"ok": True, "up_to": max_id}


@app.get("/api/conversations/{conv_id}/media")
def conv_media(conv_id: str, kind: str = Query(default="all"),
               user_id: int = Depends(get_current_user)):
    with db() as conn:
        if not is_member(conn, conv_id, user_id):
            raise HTTPException(403, "Not a member")
        if kind == "all":
            kinds = ("image", "video", "voice", "file")
        else:
            kinds = (kind,)
        rows = conn.execute(
            f"""SELECT m.id, m.kind, m.media_url, m.shape, m.file_name, m.file_size, m.created_at,
                       u.username AS sender_username, u.display_name AS sender_display
                FROM messages m JOIN users u ON u.id=m.sender_id
                WHERE m.conversation_id=%s AND m.kind = ANY(%s)
                ORDER BY m.id DESC LIMIT 100""",
            (conv_id, list(kinds)),
        ).fetchall()
    return [dict(r) for r in rows]


# ---------- message actions ----------

def get_message_or_404(conn, msg_id: int):
    row = conn.execute("SELECT * FROM messages WHERE id=%s", (msg_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Message not found")
    return row


@app.post("/api/messages/{msg_id}/react")
async def react(msg_id: int, body: ReactIn, user_id: int = Depends(get_current_user)):
    emoji = body.emoji.strip()[:16]
    if not emoji:
        raise HTTPException(400, "Empty reaction")
    with db() as conn:
        msg = get_message_or_404(conn, msg_id)
        if not is_member(conn, msg["conversation_id"], user_id):
            raise HTTPException(403, "Not a member")
        existing = conn.execute(
            "SELECT 1 FROM reactions WHERE message_id=%s AND user_id=%s AND emoji=%s",
            (msg_id, user_id, emoji),
        ).fetchone()
        if existing:
            conn.execute(
                "DELETE FROM reactions WHERE message_id=%s AND user_id=%s AND emoji=%s",
                (msg_id, user_id, emoji),
            )
        else:
            conn.execute(
                "INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (%s,%s,%s,%s)",
                (msg_id, user_id, emoji, int(time.time())),
            )
        full = message_dict(conn, msg_id)
    await emit_msg_update(msg["conversation_id"], full, user_id)
    return {"ok": True, "message": full}


@app.post("/api/messages/{msg_id}/edit")
async def edit_message(msg_id: int, body: EditIn, user_id: int = Depends(get_current_user)):
    text = body.text.strip()
    if not text or len(text) > 2000:
        raise HTTPException(400, "Invalid text")
    with db() as conn:
        msg = get_message_or_404(conn, msg_id)
        if msg["sender_id"] != user_id:
            raise HTTPException(403, "Can only edit your own messages")
        if msg["kind"] != "text":
            raise HTTPException(400, "Only text messages can be edited")
        conn.execute(
            "UPDATE messages SET text=%s, edited=TRUE WHERE id=%s", (text, msg_id)
        )
        full = message_dict(conn, msg_id)
    await emit_msg_update(msg["conversation_id"], full, user_id)
    return {"ok": True, "message": full}


@app.delete("/api/messages/{msg_id}")
async def delete_message(msg_id: int, scope: str = Query(default="me"),
                         user_id: int = Depends(get_current_user)):
    with db() as conn:
        msg = get_message_or_404(conn, msg_id)
        conv_id = msg["conversation_id"]
        if not is_member(conn, conv_id, user_id):
            raise HTTPException(403, "Not a member")
        if scope == "all":
            if msg["sender_id"] != user_id:
                raise HTTPException(403, "Can only delete your own messages for everyone")
            conn.execute("DELETE FROM messages WHERE id=%s", (msg_id,))
        else:
            conn.execute(
                "INSERT INTO message_deletions (message_id, user_id) VALUES (%s,%s) ON CONFLICT DO NOTHING",
                (msg_id, user_id),
            )
    if scope == "all":
        await manager.broadcast_to_conv(
            conv_id, {"type": "msg_deleted", "conv_id": conv_id, "message_id": msg_id,
                      "for_everyone": True}, sender_id=None)
    else:
        await manager.send_to_user(user_id, {
            "type": "msg_deleted", "conv_id": conv_id, "message_id": msg_id,
            "for_everyone": False, "for_user": user_id})
    return {"ok": True}


@app.post("/api/messages/{msg_id}/forward")
async def forward_message(msg_id: int, body: ForwardIn, user_id: int = Depends(get_current_user)):
    with db() as conn:
        msg = get_message_or_404(conn, msg_id)
        if not is_member(conn, msg["conversation_id"], user_id):
            raise HTTPException(403, "Not a member")
        if not is_member(conn, body.conv_id, user_id):
            raise HTTPException(403, "Not a member of target chat")
        ensure_conv_row(conn, body.conv_id)
        orig_sender = conn.execute(
            "SELECT username, display_name FROM users WHERE id=%s", (msg["sender_id"],)
        ).fetchone()
        fwd_from = display_name(orig_sender) if orig_sender else "?"
        row = conn.execute(
            """INSERT INTO messages (conversation_id, sender_id, text, kind, media_url, shape,
                                     file_name, file_size, forwarded_from, created_at)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
            (body.conv_id, user_id, msg["text"], msg["kind"], msg["media_url"], msg["shape"],
             msg["file_name"], msg["file_size"], fwd_from, int(time.time())),
        ).fetchone()
        full = message_dict(conn, row["id"])
    await manager.broadcast_new_message(body.conv_id, full, user_id)
    return {"ok": True, "message": full}


@app.post("/api/messages/{msg_id}/pin")
async def pin_message(msg_id: int, body: PinIn, user_id: int = Depends(get_current_user)):
    with db() as conn:
        msg = get_message_or_404(conn, msg_id)
        if not is_member(conn, msg["conversation_id"], user_id):
            raise HTTPException(403, "Not a member")
        conn.execute("UPDATE messages SET pinned=%s WHERE id=%s", (body.pinned, msg_id))
        full = message_dict(conn, msg_id)
    await emit_msg_update(msg["conversation_id"], full, user_id)
    return {"ok": True, "message": full}


# ---------- websocket ----------

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket, token: str = ""):
    user_id = ws_user_id(token)
    if user_id is None:
        await ws.close(code=4401)
        return
    await manager.connect(ws, user_id)
    await manager.send_to_user(user_id, {"type": "presence", "online": manager.online_ids()})
    try:
        while True:
            data = await ws.receive_json()
            mtype = data.get("type")
            if mtype == "ping":
                continue
            conv_id = data.get("conv_id")
            if not conv_id:
                continue
            if mtype == "typing":
                with db() as conn:
                    me = conn.execute("SELECT username, display_name FROM users WHERE id=%s", (user_id,)).fetchone()
                await manager.broadcast_to_conv(
                    conv_id,
                    {"type": "typing", "conv_id": conv_id, "user_id": user_id,
                     "username": display_name(me) if me else "?",
                     "voice": bool(data.get("voice"))},
                    sender_id=user_id,
                )
                continue
            if mtype == "read":
                with db() as conn:
                    if conv_id.startswith("saved:"):
                        continue
                    if not is_member(conn, conv_id, user_id):
                        continue
                    max_id = conn.execute(
                        "SELECT COALESCE(MAX(id),0) AS m FROM messages WHERE conversation_id=%s",
                        (conv_id,),
                    ).fetchone()["m"]
                    conn.execute(
                        """INSERT INTO members (conversation_id, user_id, last_read_id)
                           VALUES (%s,%s,%s)
                           ON CONFLICT (conversation_id, user_id)
                           DO UPDATE SET last_read_id=GREATEST(members.last_read_id, EXCLUDED.last_read_id)""",
                        (conv_id, user_id, max_id),
                    )
                await manager.broadcast_to_conv(
                    conv_id, {"type": "read", "conv_id": conv_id, "user_id": user_id, "up_to": max_id},
                    sender_id=None,
                )
                continue
            if mtype != "send":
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
            reply_to = None
            try:
                reply_to = int(data.get("reply_to")) or None
            except (TypeError, ValueError):
                reply_to = None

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
                reply_to = None
            else:
                expected = {"image": "/uploads/images/", "voice": "/uploads/voice/",
                            "video": "/uploads/videos/", "file": "/uploads/files/"}[kind]
                if not media.startswith(expected) or len(media) > 400:
                    continue
                text = ""
                if kind != "video":
                    shape = None
                if kind != "file":
                    file_name = file_size = None

            with db() as conn:
                if not is_member(conn, conv_id, user_id):
                    continue
                ensure_conv_row(conn, conv_id)
                if reply_to:
                    ok = conn.execute(
                        "SELECT 1 FROM messages WHERE id=%s AND conversation_id=%s",
                        (reply_to, conv_id),
                    ).fetchone()
                    if not ok:
                        reply_to = None
                row = conn.execute(
                    """INSERT INTO messages (conversation_id, sender_id, text, kind, media_url,
                                             shape, file_name, file_size, reply_to_id, created_at)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                    (conv_id, user_id, text, kind, media, shape, file_name, file_size,
                     reply_to, int(time.time())),
                ).fetchone()
                full = message_dict(conn, row["id"])
            await manager.broadcast_new_message(conv_id, full, user_id)
    except WebSocketDisconnect:
        pass
    except Exception:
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

    uvicorn.run("app.main:app" if __name__ == "__main__" and False else "main:app",
                host="0.0.0.0", port=int(os.environ.get("PORT", 8000)), reload=False)
