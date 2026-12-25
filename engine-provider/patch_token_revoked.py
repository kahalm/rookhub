#!/usr/bin/env python3
"""DRITTER Eingriff in den geholten Provider: verstehen, dass der Engine-Token widerrufen wurde.

Aufruf beim Bauen (NACH der Pruefsummen-Kontrolle, neben den beiden anderen) und in der CI vor den Provider-Tests:

    python3 patch_token_revoked.py /opt/provider.py

RookHub beantwortet die Abfrage einer Engine, deren Token im Profil widerrufen wurde, mit 410 und dem Code
`engine_token_revoked`. Der Provider kennt diese Antwort nicht: er schreibt sie als Fehler ins Protokoll und fragt nach
wenigen Sekunden wieder. Mit dem Eingriff meldet er in einem Satz, was zu tun ist, beendet die Engine (sie rechnet
nichts mehr und belegt sonst Speicher) und fragt nur noch alle fuenf Minuten nach. Meldet sich die Engine inzwischen
wieder an (gleiches PROVIDER_SECRET), arbeitet er ohne Neustart weiter; mit einem neuen Token startet man ihn neu.

Verankert an den Textstellen des gepinnten Stands; fehlt eine, bricht der Build ab. Ein zweiter Aufruf aendert nichts.
"""
import sys

MARK = "# patch_token_revoked:"

MAIN_OLD = """async def main(args) -> None:
"""
MAIN_NEW = """TOKEN_REVOKED_RETRY = 300  # patch_token_revoked: so viele Sekunden bis zur naechsten Nachfrage


class TokenRevoked(Exception):
    pass


async def check_revoked(res: aiohttp.ClientResponse) -> None:
    if res.status == 410 and "engine_token_revoked" in await res.text():
        raise TokenRevoked()


async def main(args) -> None:
"""

POLL_OLD = """                ) as res:
                    await check_response(res)
                    if res.status != 200:
"""
POLL_NEW = """                ) as res:
                    await check_revoked(res)
                    await check_response(res)
                    if res.status != 200:
"""

EXCEPT_OLD = """            except (aiohttp.ClientError, asyncio.TimeoutError) as err:
                logging.error("Error while trying to acquire work: %s", err)
"""
EXCEPT_NEW = """            except TokenRevoked:
                logging.error(
                    "The API token of this engine was revoked in RookHub - it gets no more work. Create a new token "
                    "with scope 'engine' in your RookHub profile, set it here and restart. Next check in %d s.",
                    TOKEN_REVOKED_RETRY)
                try:
                    await engine.stop()
                except EOFError:
                    pass
                if last_job is not None:
                    await last_job
                    last_job = None
                await engine.terminate()
                await asyncio.sleep(TOKEN_REVOKED_RETRY)
                continue
""" + EXCEPT_OLD

STEPS = [("main", MAIN_OLD, MAIN_NEW), ("Abfrage", POLL_OLD, POLL_NEW), ("Fehlerbehandlung", EXCEPT_OLD, EXCEPT_NEW)]

path = sys.argv[1] if len(sys.argv) > 1 else "/opt/provider.py"
src = open(path, encoding="utf-8").read()
if MARK in src:
    print(f"{path}: bereits gepatcht (token_revoked)")
    sys.exit(0)
for name, old, _new in STEPS:
    n = src.count(old)
    if n != 1:
        print(f"FEHLER: Textstelle {name} {n}x gefunden (erwartet 1x) in {path} — Provider-Stand pruefen, "
              f"Patch anpassen oder entfernen.", file=sys.stderr)
        sys.exit(1)
for _name, old, new in STEPS:
    src = src.replace(old, new)
open(path, "w", encoding="utf-8").write(src)
print(f"{path}: Widerruf des Engine-Tokens wird erkannt")
