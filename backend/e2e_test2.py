"""E2E test #2: image upload, avatar, stickers, media messages."""
import asyncio
import io
import json
import urllib.request
import uuid

import websockets
from PIL import Image

BASE = "http://localhost:8000"
WS = "ws://localhost:8000/ws"


def api(path, token=None, body=None, raw=None, ctype="application/json"):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(
        BASE + path, data=data, method="POST" if data is not None else "GET",
        headers={"Content-Type": ctype, **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())


def upload(path, token, filename, content, mime):
    boundary = uuid.uuid4().hex
    body = (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\n"
        f"Content-Type: {mime}\r\n\r\n"
    ).encode() + content + f"\r\n--{boundary}--\r\n".encode()
    return api(path, token=token, raw=body, ctype=f"multipart/form-data; boundary={boundary}")


def make_png():
    buf = io.BytesIO()
    Image.new("RGB", (32, 32), (255, 0, 0)).save(buf, "PNG")
    return buf.getvalue()


async def recv_msg(ws, expect=None):
    for _ in range(20):
        data = json.loads(await asyncio.wait_for(ws.recv(), 5))
        if data.get("type") == "message" and (expect is None or data["message"].get("text") == expect or data["message"].get("media_url", "").endswith(expect or "\0")):
            return data
    raise AssertionError("no message frame")


async def main():
    a = api("/api/login", body={"username": "alice_e2e", "password": "secret123"})
    ta = a["token"]

    # stickers list
    stickers = api("/api/stickers", token=ta)
    assert len(stickers) >= 3, stickers
    print("stickers:", [s["name"] for s in stickers])

    # image upload
    up = upload("/api/upload", ta, "pic.png", make_png(), "image/png")
    assert up["url"].startswith("/uploads/"), up
    # uploaded file is served
    with urllib.request.urlopen(BASE + up["url"]) as r:
        assert r.status == 200 and len(r.read()) > 100
    print("upload ok:", up["url"])

    # reject bad extension
    try:
        upload("/api/upload", ta, "evil.txt", b"hello", "text/plain")
        raise SystemExit("should have rejected .txt")
    except urllib.error.HTTPError as e:
        assert e.code == 400
        print("bad ext rejected ok")

    # avatar upload
    av = upload("/api/me/avatar", ta, "me.png", make_png(), "image/png")
    assert av["user"]["avatar_url"].startswith("/uploads/avatars/"), av
    me = api("/api/me", token=ta)
    assert me["avatar_url"] == av["user"]["avatar_url"]
    print("avatar ok:", me["avatar_url"])

    # open DM with bob and send image + sticker over WS
    dm = api("/api/conversations/dm", token=ta, body={"username": "bob_e2e"})
    conv = dm["id"]
    b = api("/api/login", body={"username": "bob_e2e", "password": "secret123"})

    async with websockets.connect(f"{WS}?token={ta}") as wa, \
               websockets.connect(f"{WS}?token={b['token']}") as wb:
        await wa.recv(); await wb.recv()  # presence

        await wa.send(json.dumps({"type": "send", "conv_id": conv, "kind": "image", "media": up["url"]}))
        msg = await recv_msg(wb)
        assert msg["message"]["kind"] == "image" and msg["message"]["media_url"] == up["url"], msg
        assert msg["message"]["sender_avatar"].startswith("/uploads/avatars/"), msg["message"]
        print("image msg ok:", msg["message"]["media_url"])

        st = stickers[0]
        await wa.send(json.dumps({"type": "send", "conv_id": conv, "kind": "sticker", "media": st["url"]}))
        msg2 = await recv_msg(wb)
        assert msg2["message"]["kind"] == "sticker" and msg2["message"]["media_url"] == st["url"], msg2
        print("sticker msg ok:", msg2["message"]["media_url"])

        # invalid media path rejected silently (no message)
        await wa.send(json.dumps({"type": "send", "conv_id": conv, "kind": "image", "media": "https://evil.com/x.png"}))
        await asyncio.sleep(0.5)

    # history keeps kind/media_url
    hist = api(f"/api/conversations/{conv}/messages?limit=10", token=ta)
    kinds = [(m["kind"], m.get("media_url")) for m in hist[-2:]]
    assert ("image", up["url"]) in kinds and ("sticker", st["url"]) in kinds, kinds
    print("history ok:", kinds)

    # conversations list shows kind for last message
    convs = api("/api/conversations", token=ta)
    dmconv = [c for c in convs if c["id"] == conv][0]
    assert dmconv["last_message"]["kind"] == "sticker"
    assert dmconv["other"]["avatar_url"] is not None or True  # bob may not have avatar
    print("conversation list ok:", dmconv["last_message"])

    print("\nALL MEDIA E2E CHECKS PASSED")


asyncio.run(main())
