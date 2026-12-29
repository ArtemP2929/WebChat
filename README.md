# Realtime Messenger

A real-time web messenger (PWA) for live conversations between people.
Telegram-Web-style dark UI, works on desktop and mobile, installable as an app.

## Stack

- **Backend:** FastAPI + WebSockets, **PostgreSQL** (via `DATABASE_URL`)
- **Frontend:** React + Vite + Tailwind CSS, PWA (manifest + service worker)
- **Auth:** PBKDF2-HMAC-SHA256 password hashing, JWT tokens (30 days)
- **Deploy:** single `Dockerfile` / `docker-compose.yml` (app + Postgres), one port (8000)

## Features

- Register / login with username + password
- Shared **General chat** for everyone
- Private **1-on-1 dialogs** — find users by login in the sidebar search
- Instant delivery over WebSockets, full message history in **PostgreSQL**
  (tables auto-created at startup via `CREATE TABLE IF NOT EXISTS`)
- Online presence indicators
- **Photo messages** — PNG/JPG/WEBP/GIF up to 5 MB, with preview before sending
- **Avatars & profiles** — tap your avatar → profile modal (change photo, online
  status); click any avatar → full-size lightbox with initials fallback
- **Voice messages** — MediaRecorder (webm/opus, mp4 fallback), timer,
  cancel/send preview, native audio player in chat
- **Video circles** — camera recording with shape masks: circle / square /
  heart / triangle (SVG clipPath + CSS clip-path), shape stored per message
- **File messages** — PDF/DOCX/XLSX/TXT/ZIP/etc. up to 25 MB, file card with
  name/size and authenticated download (`Content-Disposition: attachment`)
- **Stickers** — smiley button opens a sticker grid; add your own PNG/WEBP files
  to `static/stickers/` and they appear automatically (served at `/stickers/`)
- **Notifications** — browser Notification API + sound + unread counter in the
  tab title while the tab is hidden
- **Reliable realtime** — WS ping keepalive (25 s) for proxies, automatic
  resync of conversations + open-chat history on every (re)connect, all
  messages persisted in SQLite
- Installable PWA (Add to Home Screen on mobile, desktop install prompt)

## Configuration

| Env var | Default | Purpose |
|---|---|---|
| `PORT` | `8000` | HTTP port |
| `JWT_SECRET` | `dev-secret-change-me` | **set a random value in production** |
| `DATABASE_URL` | — (required) | PostgreSQL connection string, e.g. `postgresql://user:pass@host:5432/db` |
| `UPLOAD_DIR` | `./uploads` | where uploads are stored (served at `/uploads/`): `images/`, `voice/`, `videos/`, `files/`, `avatars/` |

Upload limits: images & voice 5 MB, video 50 MB, files 25 MB.
Allowed file extensions are whitelisted both client- and server-side
(`UPLOAD_KINDS` in `backend/main.py`).

## Railway deploy checklist

1. New Project → **+ New** → **Database → PostgreSQL** (Railway creates it and
   injects `DATABASE_URL` into services that reference it).
2. Deploy from GitHub repo → `ArtemP2929/WebChat` (Dockerfile auto-detected).
3. Variables: `JWT_SECRET` = long random string
   (`python -c "import secrets; print(secrets.token_hex(32))"`),
   `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`.
   `UPLOAD_DIR=/app/data/uploads` is already set in the Dockerfile.
4. Volume mounted at `/app/data` — persists uploaded files (photos, voice,
   videos, files, avatars). The DB lives in the Postgres plugin volume.
4. Open the `*.up.railway.app` URL — HTTPS is automatic, so the frontend uses `wss://`.
5. Verify: register two accounts → DM → send text/photo/voice/video-circle/file →
   reload page → history intact. WS ping keeps the socket alive through Railway's proxy.

> Note: voice/video recording requires camera/microphone permission — browsers
> prompt on first use; on plain-HTTP origins getUserMedia is blocked, so always
> use the HTTPS Railway URL (or localhost) for those features.

For Railway: the volume mounted at `/app/data` persists all uploads
(`UPLOAD_DIR=/app/data/uploads` is preset in the Dockerfile). The database lives
in the **Railway Postgres plugin** — its `DATABASE_URL` is injected automatically
when you reference it (`DATABASE_URL=${{Postgres.DATABASE_URL}}`).

## Quick start (Docker)

```bash
docker compose up --build
```

Open http://localhost:8000

Set a real secret before exposing to the internet:

```bash
JWT_SECRET=$(openssl rand -hex 32) docker compose up --build
```

## Local development

Backend:

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

Frontend (dev server with API/WS proxy to :8000):

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173

## Deploy for free

### Railway

1. Push this repo to GitHub.
2. railway.app → **New Project → Deploy from GitHub repo** → pick the repo.
3. Railway detects the `Dockerfile` automatically.
4. Add env var `JWT_SECRET` = a long random string (Project → Variables).
5. Add a volume mounted at `/app/data` (Project → Settings → Volumes) so the SQLite DB survives redeploys.
6. Open the generated `*.up.railway.app` URL — done.

### Render

1. Push this repo to GitHub.
2. render.com → **New → Web Service** → connect repo.
3. Build command: leave empty (Docker detected automatically) or `docker build -t app .`
4. Start command: leave empty (uses Dockerfile `CMD`).
5. Add env var `JWT_SECRET` (Environment → Add Environment Variable).
   Note: Render's free tier filesystem is ephemeral — the DB resets on redeploy.
   For persistence, upgrade to a paid disk or accept resets.
6. Deploy → open the `*.onrender.com` URL.

> On both platforms WebSockets work out of the box — no extra config needed.
> If you put the app behind a reverse proxy yourself, enable WebSocket upgrade
> support (Render/Railway handle it automatically).

## API overview

| Method | Path | Description |
|---|---|---|
| POST | `/api/register` | `{username, password}` → `{token, user}` |
| POST | `/api/login` | same |
| GET | `/api/me` | current user (Bearer token) |
| GET | `/api/users/search?q=` | find users for DM |
| GET | `/api/conversations` | conversation list with last message |
| POST | `/api/conversations/dm` | `{username}` → open/find DM |
| GET | `/api/conversations/{id}/messages?before=&limit=` | history |
| POST | `/api/upload?kind=image|voice|video|file` | upload media (multipart) → `{url}` |
| POST | `/api/me/avatar` | upload own avatar → `{user}` |
| GET | `/api/users/{id}` | public profile (username, avatar) |
| GET | `/api/download?u=/uploads/files/...&token=JWT` | file download w/ `Content-Disposition` |
| GET | `/api/stickers` | list available stickers |
| WS | `/ws?token=` | realtime messages (text/image/sticker/voice/video/file) + presence; accepts `{type:'ping'}` keepalive |

## Project layout

```
backend/main.py        FastAPI app: auth, REST, WebSocket, SQLite
backend/requirements.txt
frontend/              React + Vite + Tailwind PWA source
Dockerfile             multi-stage: node build → python slim serve
docker-compose.yml     one-command local run
```
