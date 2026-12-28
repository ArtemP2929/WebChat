"""E2E test #3: voice/video/file messages, shapes, download, profiles."""
import asyncio
import io
import json
import urllib.parse
import urllib.request
import uuid

import websockets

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
    return api(path, token=token, raw=body,
               ctype=f"multipart/form-data; boundary={boundary}")


async def recv_msg(ws, pred):
    for _ in range(25):
        data = json.loads(await asyncio.wait_for(ws.recv(), 5))
        if data.get("type") == "message" and pred(data["message"]):
            return data["message"]
    raise AssertionError("no matching message")


async def main():
    a = api("/api/login", body={"username": "alice_e2e", "password": "secret123"})
    b = api("/api/login", body={"username": "bob_e2e", "password": "secret123"})
    ta, tb = a["token"], b["token"]

    # profile endpoint
    prof = api(f"/api/users/{b['user']['id']}", token=ta)
    assert prof["username"] == "bob_e2e" and prof["is_self"] is False, prof
    print("profile ok:", prof)

    dm = api("/api/conversations/dm", token=ta, body={"username": "bob_e2e"})
    conv = dm["id"]

    # uploads of each kind
    voice = upload("/api/upload?kind=voice", ta, "v.webm", b"\x1a\x45\xdf\xa3fakeaudio", "audio/webm")
    video = upload("/api/upload?kind=video", ta, "v.webm", b"\x1a\x45\xdf\xa3fakevideo", "video/webm")
    fup = upload("/api/upload?kind=file", ta, "report.pdf", b"%PDF-1.4 fake", "application/pdf")
    assert voice["url"].startswith("/uploads/voice/")
    assert video["url"].startswith("/uploads/videos/")
    assert "__report.pdf" in fup["url"], fup
    print("uploads ok:", voice["url"], video["url"], fup["url"])

    # file kind rejects disallowed ext
    try:
        upload("/api/upload?kind=file", ta, "evil.exe", b"MZ", "application/octet-stream")
        raise SystemExit("exe should be rejected")
    except urllib.error.HTTPError as e:
        assert e.code == 400
        print("exe rejected ok")

    async with websockets.connect(f"{WS}?token={ta}") as wa, \
               websockets.connect(f"{WS}?token={tb}") as wb:
        await wa.recv(); await wb.recv()

        # voice message
        await wa.send(json.dumps({"type": "send", "conv_id": conv, "kind": "voice", "media": voice["url"]}))
        m = await recv_msg(wb, lambda m: m.get("kind") == "voice")
        assert m["media_url"] == voice["url"]
        print("voice msg ok")

        # video message with heart shape
        await wa.send(json.dumps({"type": "send", "conv_id": conv, "kind": "video",
                                  "media": video["url"], "shape": "heart"}))
        m = await recv_msg(wb, lambda m: m.get("kind") == "video")
        assert m["shape"] == "heart", m
        print("video msg ok, shape:", m["shape"])

        # invalid shape is dropped to None
        await wa.send(json.dumps({"type": "send", "conv_id": conv, "kind": "video",
                                  "media": video["url"], "shape": "naughty"}))
        m = await recv_msg(wb, lambda m: m.get("kind") == "video" and m.get("shape") is None)
        print("invalid shape sanitized ok")

        # file message
        await wa.send(json.dumps({"type": "send", "conv_id": conv, "kind": "file",
                                  "media": fup["url"], "file_name": "report.pdf", "file_size": 1234}))
        m = await recv_msg(wb, lambda m: m.get("kind") == "file")
        assert m["file_name"] == "report.pdf" and m["file_size"] == 1234, m
        print("file msg ok:", m["file_name"], m["file_size"])

        # bogus media path rejected (no message arrives)
        await wa.send(json.dumps({"type": "send", "conv_id": conv, "kind": "file",
                                  "media": "/uploads/files/../secret", "file_name": "x"}))
        await asyncio.sleep(0.5)

    # download endpoint with token query param
    dl_path = "/api/download?u=" + urllib.parse.quote(fup["url"], safe="") + "&token=" + ta
    with urllib.request.urlopen(BASE + dl_path) as r:
        data = r.read()
        assert r.status == 200 and b"%PDF" in data
        cd = r.headers.get("Content-Disposition", "")
        assert "report.pdf" in cd, cd
    print("download ok:", cd)

    # history contains all kinds
    hist = api(f"/api/conversations/{conv}/messages?limit=20", token=tb)
    kinds = [m["kind"] for m in hist]
    assert all(k in kinds for k in ("voice", "video", "file")), kinds
    print("history kinds:", kinds)

    print("\nALL MEDIA2 E2E CHECKS PASSED")


asyncio.run(main())
