#!/usr/bin/env python3
"""Vorhandene Dubletten im Partiebestand der Spielervorbereitung zusammenführen: ruft POST /api/prep/admin/dedupe
(Recht prep.manage) Portion für Portion auf. Die Regel steht auf dem Server (PrepPgn.SameLongGame).

Ohne --apply ist es ein Probelauf: er zählt und zeigt Beispiele, ändert aber nichts.
Mit --apply (oder --log=DATEI auch im Probelauf) steht jedes Paar in einer CSV-Datei, mit allen Feldern beider Fassungen. Sie wird je
Portion VOR dem Zusammenführen geschrieben: auch nach einem Abbruch fehlt dort keine gelöschte Partie.

    ROOKHUB_PASSWORD=… python3 scripts/prep-dedupe.py --api https://rookhub.example --user admin
    ROOKHUB_PASSWORD=… python3 scripts/prep-dedupe.py --api https://rookhub.example --user admin --apply

Jede Portion ist auf dem Server eine Transaktion. Nach einem Abbruch einfach neu starten (schon Zusammengeführtes wird
nicht mehr gefunden) oder mit --after=MARKE bei der zuletzt gemeldeten Marke fortsetzen. Nicht neben prep-import.py starten.
"""
import argparse
import csv
import importlib.util
import os
import sys
import time
import urllib.parse

_spec = importlib.util.spec_from_file_location(
    "prep_import", os.path.join(os.path.dirname(os.path.abspath(__file__)), "prep-import.py"))
_import = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_import)
Api, ApiError = _import.Api, _import.ApiError

SOURCES = {1: "Mega", 2: "Lumbra", 3: "Mega+Lumbra"}
FIELDS = ["id", "white", "whiteFideId", "whiteElo", "black", "blackFideId", "blackElo", "event", "site", "round", "eco", "sources",
          "whiteId", "blackId", "eventId"]


def parse_args(argv):
    p = argparse.ArgumentParser(description="Dubletten im Partiebestand zusammenführen (ohne --apply nur Probelauf)")
    p.add_argument("--api", required=True, help="Basis-URL der RookHub-API (ohne /api)")
    p.add_argument("--token", default=os.environ.get("ROOKHUB_TOKEN"), help="JWT (sonst --user + ROOKHUB_PASSWORD)")
    p.add_argument("--user")
    p.add_argument("--apply", action="store_true", help="wirklich zusammenführen")
    p.add_argument("--after", type=int, help="bei dieser Marke fortsetzen (--after=-123)")
    p.add_argument("--take", type=int, default=2000, help="Zugfolgen je Portion (höchstens 10000)")
    p.add_argument("--max-portions", type=int, default=0, help="nach so vielen Portionen aufhören (0 = alle)")
    p.add_argument("--examples", type=int, default=20, help="so viele Beispiele zeigen")
    p.add_argument("--log", help="CSV-Datei für alle Paare (darf noch nicht bestehen; mit --apply sonst prep-dedupe-<Zeit>.csv)")
    p.add_argument("--rate", type=float, default=60, help="höchstens so viele Anfragen je Minute")
    p.add_argument("--retries", type=int, default=5)
    p.add_argument("--timeout", type=float, default=300, help="Sekunden je Anfrage (hinter nginx gelten dessen 60 s)")
    return p.parse_args(argv)


def side(name, fide):
    return (name or "?") + (f" [{fide}]" if fide else "")


def version(v):
    return (f"{side(v['white'], v['whiteFideId'])} – {side(v['black'], v['blackFideId'])}"
            f" ({SOURCES.get(v['sources'], '?')}, Id {v['id']})")


class PairLog:
    """Protokoll aller Paare: eine Zeile je Paar, erst die gelöschte, dann die bleibende Fassung. Semikolon und BOM für Excel."""

    def __init__(self, path):
        self.path = path
        self.file = open(path, "x", encoding="utf-8-sig", newline="")
        self.csv = csv.writer(self.file, delimiter=";")
        self.csv.writerow(["playedOn", "result", "plies"] + ["removed_" + f for f in FIELDS] + ["kept_" + f for f in FIELDS])

    def write(self, pairs):
        for p in pairs:
            row = [p["playedOn"], p["result"], p["plies"]]
            for v in (p["removed"], p["kept"]):
                row += [SOURCES.get(v["sources"], v["sources"]) if f == "sources" else v.get(f) for f in FIELDS]
            self.csv.writerow(row)
        self.file.flush()
        os.fsync(self.file.fileno())

    def close(self):
        self.file.close()


def run(a, api, out=sys.stdout):
    path = a.log or (time.strftime("prep-dedupe-%Y%m%d-%H%M%S.csv") if a.apply else None)
    log = PairLog(path) if path else None
    try:
        return portions(a, api, log, out)
    finally:
        if log:
            log.close()


def portions(a, api, log, out):
    def call(dry_run, after, to=None):
        q = {"dryRun": "true" if dry_run else "false", "take": a.take}
        if after is not None:
            q["after"] = after
        if to is not None:
            q["to"] = to
        if log and dry_run:
            q["pairs"] = "true"
        return api._send("POST", "/api/prep/admin/dedupe?" + urllib.parse.urlencode(q), b"")

    totals = {"portions": 0, "groups": 0, "removed": 0, "moved": 0}
    after, shown = a.after, 0
    while True:
        r = call(True, after)
        if log:
            log.write(r["pairs"])
        if a.apply and r["removed"]:
            done = call(False, after, r["next"])   # dieselben Zugfolgen wie im Probelauf
            if done["removed"] != r["removed"]:
                print(f"  Hinweis: {r['removed']} Paare im Protokoll, {done['removed']} jetzt zusammengeführt"
                      " (nach einem wiederholten Aufruf normal)", file=out, flush=True)
            r["millis"] += done["millis"]
        totals["portions"] += 1
        for k in ("groups", "removed", "moved"):
            totals[k] += r[k]
        for e in r["examples"][:max(0, a.examples - shown)]:
            shown += 1
            print(f"  {e['playedOn']} {e['result']}, {e['plies']} Halbzüge\n    bleibt  {version(e['kept'])}\n"
                  f"    entfällt {version(e['removed'])}", file=out)
        after = r["next"]
        # Die Marken sind Hashes, also gleichmäßig über alle 64-Bit-Zahlen verteilt.
        done = 100.0 if after is None else (int(after) + 2 ** 63) / 2 ** 64 * 100
        print(f"{done:5.1f} %: {totals['groups']} Zugfolgen geprüft, {totals['removed']} Dubletten, Server {r['millis']} ms"
              + (f", Marke {after}" if after is not None else ""), file=out, flush=True)
        if after is None or (a.max_portions and totals["portions"] >= a.max_portions):
            break
    print(f"{'zusammengeführt' if a.apply else 'Probelauf, nichts geändert'}: {totals['removed']} Dubletten,"
          f" {totals['moved']} Seiten zum Spieler der anderen Fassung"
          + (f"\nProtokoll: {log.path}" if log else ""), file=out, flush=True)
    return totals


def main(argv=None):
    a = parse_args(argv if argv is not None else sys.argv[1:])
    api = Api(a.api, token=a.token, user=a.user, password=os.environ.get("ROOKHUB_PASSWORD"), rate=a.rate,
              retries=a.retries, timeout=a.timeout)
    if not api.token and not (a.user and api.password):
        print("Anmeldung fehlt: --token/ROOKHUB_TOKEN oder --user mit ROOKHUB_PASSWORD", file=sys.stderr)
        return 2
    try:
        if not api.token:
            api.login()
        run(a, api)
    except ApiError as e:
        print(f"Abbruch: {e} — derselbe Aufruf macht weiter", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
