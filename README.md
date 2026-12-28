# Realtime Messenger

A real-time web messenger (PWA) for live conversations between people.
Telegram-Web-style dark UI, works on desktop and mobile, installable as an app.

## Stack

- **Backend:** FastAPI + WebSockets, SQLite (zero external services)
- **Frontend:** React + Vite + Tailwind CSS, PWA (manifest + service worker)
- **Auth:** PBKDF2-HMAC-SHA256 password hashing, JWT tokens (30 days)
- **Deploy:** single `Dockerfile` / `docker-compose.yml`, one port (8000)

## Features

- Register / login with username + password
- Shared **General chat** for everyone
- Private **1-on-1 dialogs** — find users by login in the sidebar search
- Instant delivery over WebSockets, full message history in SQLite
- Online presence indicators
- **Photo messages** — PNG/JPG/WEBP/GIF up to 5 MB, with preview before sending
- **Avatars** — tap your avatar in the sidebar to upload one (PNG/JPG/WEBP/GIF)
- **Stickers** — smiley button opens a sticker grid; add your own PNG/WEBP files
  to `static/stickers/` and they appear automatically (served at `/stickers/`)
- **Notifications** — browser Notification API + sound + unread counter in the
  tab title while the tab is hidden
- Installable PWA (Add to Home Screen on mobile, desktop install prompt)

## Configuration

| Env var | Default | Purpose |
|---|---|---|
| `PORT` | `8000` | HTTP port |
| `JWT_SECRET` | `dev-secret-change-me` | **set a random value in production** |
| `DB_PATH` | `./data/messenger.db` | SQLite file location |
| `UPLOAD_DIR` | `./uploads` | where photos & avatars are stored (served at `/uploads/`) |

For Railway: keep the volume mounted at `/app/data` — the Dockerfile already sets
`DB_PATH=/app/data/messenger.db` and `UPLOAD_DIR=/app/data/uploads`, so both the
database and uploaded files persist across redeploys.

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
| POST | `/api/upload` | upload image (multipart, ≤5 MB) → `{url}` |
| POST | `/api/me/avatar` | upload own avatar → `{user}` |
| GET | `/api/stickers` | list available stickers |
| WS | `/ws?token=` | realtime messages (text/image/sticker) + presence |

## Project layout

```
backend/main.py        FastAPI app: auth, REST, WebSocket, SQLite
backend/requirements.txt
frontend/              React + Vite + Tailwind PWA source
Dockerfile             multi-stage: node build → python slim serve
docker-compose.yml     one-command local run
```
