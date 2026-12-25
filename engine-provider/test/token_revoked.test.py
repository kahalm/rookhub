#!/usr/bin/env python3
"""Widerrufener Engine-Token: klare Meldung, Engine beendet, keine Nachfrage im Sekundentakt.

    python3 test/token_revoked.test.py /tmp/provider.py

Ein nachgebauter Broker nimmt die Anmeldung an, gibt einen Auftrag aus, beendet dessen Upload und antwortet auf jede
weitere Abfrage mit 410 `engine_token_revoked`, spaeter wieder mit Arbeit. Erwartet den GEPATCHTEN Provider
(patch_token_revoked.py); ungepatcht ist der Test rot.
"""
import asyncio
import importlib.util
import logging
import os
import shlex
import sys
import types

from aiohttp import web

HERE = os.path.dirname(os.path.abspath(__file__))
START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"


def work(jid, depth):
    return {"id": jid, "work": {"sessionId": "s1", "threads": 1, "hash": 16, "multiPv": 1, "variant": "chess",
                                "initialFen": START, "moves": [], "depth": depth}}


async def main():
    spec = importlib.util.spec_from_file_location("provider", sys.argv[1])
    provider = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(provider)
    provider.TOKEN_REVOKED_RETRY = 2

    polls, uploads, lines = [], [], []
    loop = asyncio.get_running_loop()

    class Capture(logging.Handler):
        def emit(self, record):
            lines.append(record.getMessage())

    logging.getLogger().addHandler(Capture())
    done = asyncio.Event()

    async def acquire(_request):
        polls.append(loop.time())
        if len(polls) == 1:
            return web.json_response(work("job1", 230))   # rechnet lange
        if len(polls) <= 3:
            return web.json_response({"message": "revoked", "code": "engine_token_revoked"}, status=410)
        if len(polls) == 4:
            return web.json_response(work("job2", 5))     # wieder angemeldet
        await asyncio.sleep(0.5)
        return web.Response(status=204)

    async def upload(request):
        jid = request.match_info["id"]
        uploads.append(jid)
        if jid == "job1":
            await request.content.readline()
            return web.Response()                         # Auftrag entzogen: Antwort vor dem Ende der Suche
        async for line in request.content:
            if line.startswith(b"bestmove"):
                done.set()
        return web.Response()

    async def registered(_request):
        return web.json_response([])

    async def register(_request):
        return web.json_response({"id": "rhe_test"})

    app = web.Application()
    app.router.add_get("/api/external-engine", registered)
    app.router.add_post("/api/external-engine", register)
    app.router.add_post("/api/external-engine/work", acquire)
    app.router.add_post("/api/external-engine/work/{id}", upload)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    url = f"http://127.0.0.1:{site._server.sockets[0].getsockname()[1]}"

    engine = f"{shlex.quote(sys.executable)} {shlex.quote(os.path.join(HERE, 'fake_uci_engine.py'))}"
    args = types.SimpleNamespace(engine=engine, name="Test", lichess=url, broker=url, token="x", provider_secret="s" * 20,
                                 max_threads=1, max_hash=16, keep_alive=300, setoption=[])
    terminated = []
    original = provider.Engine.terminate

    async def terminate(self):
        await original(self)
        terminated.append(self.alive())

    provider.Engine.terminate = terminate
    task = asyncio.create_task(provider.main(args))
    waiter = asyncio.create_task(done.wait())
    await asyncio.wait({task, waiter}, timeout=30, return_when=asyncio.FIRST_COMPLETED)
    ok = done.is_set()
    task.cancel()
    waiter.cancel()
    await asyncio.gather(task, waiter, return_exceptions=True)
    await runner.cleanup()

    def check(cond, text):
        print(("ok   " if cond else "FAIL ") + text)
        return cond

    result = [
        check(ok, f"nach der Neuanmeldung arbeitet er weiter (Uploads: {uploads})"),
        check(any("revoked in RookHub" in x and "new token" in x for x in lines), "verstaendliche Meldung"),
        check(terminated[:1] == [False], "Engine beendet"),
        check(len(polls) >= 4 and all(b - a >= 1.9 for a, b in zip(polls[1:3], polls[2:4])), "wartet zwischen den Nachfragen"),
    ]
    sys.exit(0 if all(result) else 1)


asyncio.run(main())
