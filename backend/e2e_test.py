"""E2E test: two users register, DM each other, history persists."""
import asyncio
import json
import urllib.request

import websockets

BASE = "http://localhost:8000"
WS = "ws://localhost:8000/ws"


def api(path, token=None, body=None, method=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        BASE + path, data=data, method=method or ("POST" if body else "GET"),
        headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})},
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())


async def main():
    # fresh-ish users
    for name in ("alice_e2e", "bob_e2e"):
        try:
            api("/api/register", body={"username": name, "password": "secret123"})
        except Exception:
            pass
    a = api("/api/login", body={"username": "alice_e2e", "password": "secret123"})
    b = api("/api/login", body={"username": "bob_e2e", "password": "secret123"})
    ta, tb = a["token"], b["token"]
    print("login alice:", a["user"], "| login bob:", b["user"])

    # user search
    found = api("/api/users/search?q=bob", token=ta)
    assert any(u["username"] == "bob_e2e" for u in found), found
    print("search ok:", found)

    # open DM
    dm = api("/api/conversations/dm", token=ta, body={"username": "bob_e2e"})
    conv_id = dm["id"]
    print("dm conv:", conv_id)

    # connect both websockets
    async def recv_msg(ws, expect_text=None):
        for _ in range(20):
            data = json.loads(await asyncio.wait_for(ws.recv(), 5))
            if data.get("type") == "message" and (expect_text is None or data["message"]["text"] == expect_text):
                return data
        raise AssertionError(f"no message frame received (expected {expect_text!r})")

    async with websockets.connect(f"{WS}?token={ta}") as wa, \
               websockets.connect(f"{WS}?token={tb}") as wb:
        # drain presence messages
        pa = json.loads(await asyncio.wait_for(wa.recv(), 5))
        pb = json.loads(await asyncio.wait_for(wb.recv(), 5))
        print("presence alice sees:", pa["online"], "| bob sees:", pb["online"])
        assert a["user"]["id"] in pa["online"] and b["user"]["id"] in pb["online"]

        # alice sends, bob receives
        await wa.send(json.dumps({"type": "send", "conv_id": conv_id, "text": "hello bob!"}))
        msg = await recv_msg(wb, "hello bob!")
        assert msg["type"] == "message" and msg["conv_id"] == conv_id, msg
        assert msg["message"]["text"] == "hello bob!" and msg["message"]["sender_username"] == "alice_e2e"
        print("bob received:", msg["message"])

        # bob replies to alice
        await wb.send(json.dumps({"type": "send", "conv_id": conv_id, "text": "hi alice"}))
        msg2 = await recv_msg(wa, "hi alice")
        print("alice received:", msg2["message"])

        # general chat broadcast
        await wa.send(json.dumps({"type": "send", "conv_id": "general", "text": "general hello"}))
        msg3 = await recv_msg(wb, "general hello")
        assert msg3["conv_id"] == "general"
        print("general broadcast ok:", msg3["message"]["text"])

    # history persists via REST after "reload" (new connections)
    hist = api(f"/api/conversations/{conv_id}/messages", token=tb)
    texts = [m["text"] for m in hist]
    assert "hello bob!" in texts and "hi alice" in texts, texts
    print("history persisted:", texts)

    # conversations list
    convs = api("/api/conversations", token=ta)
    print("alice conversations:", [(c["type"], c["title"]) for c in convs])
    assert any(c["id"] == conv_id for c in convs)

    print("\nALL E2E CHECKS PASSED")


asyncio.run(main())
