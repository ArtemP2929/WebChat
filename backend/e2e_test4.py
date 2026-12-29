import asyncio, json, urllib.request, urllib.parse

BASE = "http://localhost:8000"
WS = "ws://localhost:8000/ws"


def api(path, token=None, body=None, method=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method or ("POST" if body is not None else "GET"))
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read())


async def ws_connect(token):
    import websockets
    return await websockets.connect(f"{WS}?token={urllib.parse.quote(token)}")


async def recv_until(ws, pred, timeout=8):
    import asyncio as aio
    end = aio.get_event_loop().time() + timeout
    while aio.get_event_loop().time() < end:
        msg = json.loads(await aio.wait_for(ws.recv(), timeout=max(0.1, end - aio.get_event_loop().time())))
        if pred(msg):
            return msg
    raise TimeoutError("no matching frame")


async def main():
    # fresh users
    for name in ("carol_v2", "dave_v2"):
        try:
            api("/api/register", body={"username": name, "password": "secret123"})
        except Exception:
            pass
    a = api("/api/login", body={"username": "carol_v2", "password": "secret123"})
    b = api("/api/login", body={"username": "dave_v2", "password": "secret123"})
    ta, tb = a["token"], b["token"]
    uid_a, uid_b = a["user"]["id"], b["user"]["id"]

    dm = api("/api/conversations/dm", token=ta, body={"username": "dave_v2"})
    conv = dm["id"]

    wa = await ws_connect(ta)
    wb = await ws_connect(tb)
    await recv_until(wa, lambda m: m.get("type") == "presence")
    await recv_until(wb, lambda m: m.get("type") == "presence")

    # --- text + reply ---
    await wa.send(json.dumps({"type": "send", "conv_id": conv, "kind": "text", "text": "first msg"}))
    m1 = (await recv_until(wb, lambda m: m.get("type") == "message"))["message"]
    await wa.send(json.dumps({"type": "send", "conv_id": conv, "kind": "text",
                              "text": "reply here", "reply_to": m1["id"]}))
    m2 = (await recv_until(wb, lambda m: m.get("type") == "message" and m["message"].get("reply_to_id") == m1["id"]))["message"]
    assert m2["reply_to"] and m2["reply_to"]["text"] == "first msg", m2
    print("reply ok:", m2["reply_to"]["text"])

    # --- edit ---
    r = api(f"/api/messages/{m2['id']}/edit", token=ta, body={"text": "reply edited"})
    upd = (await recv_until(wb, lambda m: m.get("type") == "msg_update" and m["message"]["id"] == m2["id"]))["message"]
    assert upd["text"] == "reply edited" and upd["edited"], upd
    print("edit ok")

    # --- reaction ---
    api(f"/api/messages/{m1['id']}/react", token=tb, body={"emoji": "❤️"})
    ru = (await recv_until(wa, lambda m: m.get("type") == "msg_update" and m["message"]["id"] == m1["id"]))["message"]
    assert any(x["emoji"] == "❤️" and uid_b in x["user_ids"] for x in ru["reactions"]), ru["reactions"]
    # toggle off
    api(f"/api/messages/{m1['id']}/react", token=tb, body={"emoji": "❤️"})
    ru2 = (await recv_until(wa, lambda m: m.get("type") == "msg_update" and m["message"]["id"] == m1["id"] and not m["message"]["reactions"]))["message"]
    print("reaction toggle ok")

    # --- pin ---
    api(f"/api/messages/{m1['id']}/pin", token=ta, body={"pinned": True})
    pin_ev = (await recv_until(wb, lambda m: m.get("type") == "msg_update" and m["message"]["id"] == m1["id"] and m["message"].get("pinned")))["message"]
    assert pin_ev["pinned"]
    print("pin ok")

    # --- read receipts ---
    await wb.send(json.dumps({"type": "read", "conv_id": conv}))
    rd = (await recv_until(wa, lambda m: m.get("type") == "read" and m.get("user_id") == uid_b))["up_to"]
    assert rd >= m2["id"], (rd, m2["id"])
    convs = api("/api/conversations", token=ta)
    c = next(x for x in convs if x["id"] == conv)
    assert c["peer_read_id"] >= m2["id"]
    print("read receipt ok, peer_read_id:", c["peer_read_id"])

    # --- typing ---
    await wb.send(json.dumps({"type": "typing", "conv_id": conv}))
    ty = (await recv_until(wa, lambda m: m.get("type") == "typing" and m.get("user_id") == uid_b))
    assert ty["username"] == "dave_v2"
    print("typing ok")

    # --- forward to saved ---
    saved_id = f"saved:{uid_a}"
    fr = api(f"/api/messages/{m1['id']}/forward", token=ta, body={"conv_id": saved_id})
    fwd = fr["message"]
    assert fwd["forwarded_from"] == "carol_v2" and fwd["conversation_id"] == saved_id
    print("forward to saved ok")

    # --- saved appears in conv list ---
    convs = api("/api/conversations", token=ta)
    assert any(c["id"] == saved_id and c["type"] == "saved" for c in convs)
    saved_msgs = api(f"/api/conversations/{saved_id}/messages", token=ta)
    assert any(m["id"] == fwd["id"] for m in saved_msgs)
    print("saved messages ok")

    # --- group chat ---
    g = api("/api/conversations/group", token=ta, body={"title": "Test Group", "member_ids": [uid_b]})
    gid = g["id"]
    convs_b = api("/api/conversations", token=tb)
    gc = next(c for c in convs_b if c["id"] == gid)
    assert gc["type"] == "group" and gc["title"] == "Test Group" and len(gc["members"]) == 2
    await wa.send(json.dumps({"type": "send", "conv_id": gid, "kind": "text", "text": "group hello"}))
    gm = (await recv_until(wb, lambda m: m.get("type") == "message" and m.get("conv_id") == gid))["message"]
    assert gm["sender_id"] == uid_a
    print("group ok")

    # --- delete for me ---
    await wa.send(json.dumps({"type": "send", "conv_id": conv, "kind": "text", "text": "delete me pls"}))
    dm_msg = (await recv_until(wb, lambda m: m.get("type") == "message" and m["message"].get("text") == "delete me pls"))["message"]
    api(f"/api/messages/{dm_msg['id']}?scope=me", token=tb, method="DELETE")
    # bob's next history fetch should not contain it
    hist = api(f"/api/conversations/{conv}/messages?limit=50", token=tb)
    assert not any(m["id"] == dm_msg["id"] for m in hist)
    hist_a = api(f"/api/conversations/{conv}/messages?limit=50", token=ta)
    assert any(m["id"] == dm_msg["id"] for m in hist_a)
    print("delete-for-me ok")

    # --- delete for everyone ---
    api(f"/api/messages/{dm_msg['id']}?scope=all", token=ta, method="DELETE")
    hist_a = api(f"/api/conversations/{conv}/messages?limit=50", token=ta)
    assert not any(m["id"] == dm_msg["id"] for m in hist_a)
    print("delete-for-all ok")

    # --- media tab ---
    media = api(f"/api/conversations/{conv}/media?kind=image", token=ta)
    assert isinstance(media, list)
    print("media endpoint ok")

    await wa.close(); await wb.close()
    print("\nALL V2 E2E CHECKS PASSED")


asyncio.run(main())
