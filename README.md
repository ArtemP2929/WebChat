# WebChat

A Telegram Web (K/A)-style real-time messenger PWA. Dark theme, three-pane
layout, groups, Saved Messages, reactions, replies, pins, read receipts,
voice/video-circle/file messages, installable on desktop and mobile.

## Stack

- **Backend:** FastAPI + WebSockets, **PostgreSQL** (via `DATABASE_URL`)
- **Frontend:** React + Vite + Tailwind CSS, PWA (manifest + service worker)
- **Auth:** PBKDF2-HMAC-SHA256 password hashing, JWT + DB-backed sessions
- **Deploy:** single `Dockerfile` / `docker-compose.yml` (app + Postgres), one port (8000)

## Features

- Register / login with `@username` + password; sessions persist in Postgres
  (survive redeploys and page reloads)
- **General chat** for everyone, private **DMs**, **group chats**, and
  **Saved Messages** (personal cloud — forward anything to yourself)
- Telegram-style UI: sidebar with search + unread badges + online dots,
  chat header with "typing…" / "online" status, patterned chat background,
  floating date separators, message bubbles with tails, right profile panel
  with media tabs (Photos / Videos / Files / Voice)
- **Message actions** (right-click / long-press): Reply (quote preview),
  Edit ("edited" mark), Copy, Forward, Pin/Unpin (📌 bar on top),
  Delete for me / for everyone, quick emoji reactions under the bubble
- **Read receipts** — ✓ sent / ✓✓ read (per-member `last_read_id` in Postgres)
- **Typing indicator** — "X is typing…" / "X is recording…" over WS
- **Media:** photos with lightbox, voice messages (MediaRecorder, waveform
  player, 1x/1.5x/2x speed), video circles with shape masks
  (circle/square/heart/triangle), stickers (`static/stickers/`), files with
  download cards
- **Profiles:** edit name/username/bio/avatar; view any user's profile
- **Notifications:** browser Notification API + sound + unread counter in
  the tab title while hidden
- **Reliable realtime:** WS ping keepalive (25 s) for proxies, automatic
  resync of conversations + open-chat history on every (re)connect
- All data in PostgreSQL (users, sessions, conversations, members, messages,
  reactions, deletions, read positions); uploads on disk in `UPLOAD_DIR`

## Configuration

| Env var | Default | Purpose |
|---|---|---|
| `PORT` | `8000` | HTTP port |
| `JWT_SECRET` | `dev-secret-change-me` | **set a random value in production** |
| `DATABASE_URL` | — (required) | PostgreSQL connection string |
| `UPLOAD_DIR` | `./uploads` | uploads root (served at `/uploads/`): `images/`, `voice/`, `videos/`, `files/`, `avatars/` |

Tables are auto-created/updated at startup (`CREATE TABLE IF NOT EXISTS` +
`ALTER TABLE … ADD COLUMN IF NOT EXISTS`). Upload limits: images & voice
5 MB, video 50 MB, files 25 MB — whitelisted client- and server-side.

## Railway deploy checklist

1. New Project → **+ New** → **Database → PostgreSQL**.
2. Deploy from GitHub repo → `ArtemP2929/WebChat` (Dockerfile auto-detected).
3. Variables: `JWT_SECRET` = long random string
   (`python -c "import secrets; print(secrets.token_hex(32))"`),
   `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`.
   `UPLOAD_DIR=/app/data/uploads` is already set in the Dockerfile.
4. Volume mounted at `/app/data` — persists uploaded files. The DB lives in
   the Postgres plugin.
5. Open the `*.up.railway.app` URL — HTTPS is automatic → `wss://` works.
6. Verify: register two accounts → DM → text/photo/voice/video-circle/file →
   reply/react/pin → reload → history intact.

> Voice/video recording needs camera/mic permission — browsers only allow
> `getUserMedia` on HTTPS or localhost, so always use the Railway URL
> (or localhost) for those features.

## Verify tables were created

After deploy, in the Railway Postgres plugin → **Data** tab, or via `psql`:

```sql
\dt
-- users, sessions, conversations, members, messages, reactions,
-- message_deletions
SELECT count(*) FROM users;
SELECT id, type, title FROM conversations;
```

## Local development

Backend (needs `DATABASE_URL`):

```bash
cd backend
pip install -r requirements.txt
DATABASE_URL=postgresql://user:pass@localhost:5432/webchat uvicorn main:app --reload --port 8000
```

Frontend dev server (proxies API/WS to :8000):

```bash
cd frontend
npm install
npm run dev
```

## E2E tests

```bash
cd backend
python e2e_test.py    # auth, DM, general, history
python e2e_test2.py   # uploads, avatars, stickers
python e2e_test3.py   # voice/video+shape/files/download/profiles
python e2e_test4.py   # v2: replies, edit, reactions, pins, reads, typing,
                      #     forward, saved, groups, deletes
```

All hit `http://localhost:8000` and require the backend running with a
reachable `DATABASE_URL`.

## Docker

```bash
docker compose up --build   # app + postgres:16, http://localhost:8000
```

## API overview

| Method | Path | Description |
|---|---|---|
| POST | `/api/register` `/api/login` | `{username, password}` → `{token, user}` |
| POST | `/api/logout` | revoke session |
| GET/PATCH | `/api/me` | profile read / update (name, username, bio) |
| POST/DELETE | `/api/me/avatar` | set / remove avatar |
| GET | `/api/users` | all users (group picker) |
| GET | `/api/users/search?q=` | find users |
| GET | `/api/users/{id}` | public profile |
| GET | `/api/conversations` | chat list w/ unread, last msg, peer read |
| POST | `/api/conversations/dm` | `{username}` → DM id |
| POST | `/api/conversations/group` | `{title, member_ids}` → group id |
| GET | `/api/conversations/{id}/messages?before=&limit=&q=` | history / search |
| POST | `/api/conversations/{id}/read` | mark read (also via WS `{type:'read'}`) |
| GET | `/api/conversations/{id}/media?kind=` | media tab items |
| POST | `/api/upload?kind=image\|voice\|video\|file` | upload → `{url}` |
| POST | `/api/messages/{id}/react` | `{emoji}` toggle reaction |
| POST | `/api/messages/{id}/edit` | `{text}` (own text msgs) |
| DELETE | `/api/messages/{id}?scope=me\|all` | delete |
| POST | `/api/messages/{id}/forward` | `{conv_id}` |
| POST | `/api/messages/{id}/pin` | `{pinned}` |
| GET | `/api/download?u=&token=` | file download |
| GET | `/api/stickers` | sticker list |
| WS | `/ws?token=` | realtime: `send`, `typing`, `read`, `ping` |

WS client→server frames: `{type:'send', conv_id, kind, text, media, shape,
file_name, file_size, reply_to}`, `{type:'typing', conv_id}`,
`{type:'read', conv_id}`, `{type:'ping'}`.
Server→client: `message`, `msg_update`, `msg_deleted`, `read`, `typing`,
`presence`.

## Project layout

```
backend/main.py        FastAPI app: auth, REST, WebSocket, Postgres
backend/e2e_test*.py   end-to-end suites
frontend/src/          React + Vite + Tailwind PWA
  App.jsx              state, WS, notifications, routing
  components/          Sidebar, ChatArea, Composer, MessageBubble,
                       ContextMenu, RightPanel, SettingsModal, GroupModal,
                       EmojiStickerPanel, VoicePlayer, RecorderOverlay,
                       Lightbox, AuthScreen, ui.jsx
static/stickers/       sticker PNG/WEBP pack (add your own files)
Dockerfile             multi-stage: node build → python slim serve
docker-compose.yml     app + postgres:16
```
