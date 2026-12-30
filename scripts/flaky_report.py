#!/usr/bin/env python3
"""Liste der zufaellig ausfallenden Tests aus mehreren Laeufen (.github/workflows/flaky-tests.yml).

    python3 scripts/flaky_report.py <ordner> [--summary $GITHUB_STEP_SUMMARY]

Liest unter <ordner> `karma-<projekt>-<startwert>-<ms>.json` (scripts/flaky-frontend.sh) und `*.trx` (dotnet test) und
schreibt eine Tabelle: Bereich, Test, wie oft rot, mit welchem Startwert.

Ende 0 = kein Test rot, 1 = mindestens einer rot oder ein Lauf abgebrochen, 2 = gar kein Ergebnis gefunden.
"""
import argparse
import json
import re
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

TRX = "{http://microsoft.com/schemas/VisualStudio/TeamTest/2010}"
KARMA = re.compile(r"karma-(.+)-\d+-\d+\.json$")


def read_karma(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    start = f"Startwert {data['seed']}"
    if data.get("delayMs"):
        start += f", {data['delayMs']} ms verzögert"
    failed = {f["test"]: f["message"] for f in data["failed"]}
    # „grün“ ohne einen einzigen Test ist kein grüner Lauf.
    return KARMA.search(path.name).group(1), start, failed, data["aborted"] or not (data["passed"] or failed)


def read_trx(path):
    # Server-Tests laufen parallel, es gibt keinen Startwert: genannt wird die Datei des Laufs.
    root = ET.parse(path).getroot()
    results = list(root.iter(f"{TRX}UnitTestResult"))
    failed = {r.get("testName"): (r.findtext(f".//{TRX}Message") or "").strip().split("\n")[0]
              for r in results if r.get("outcome") == "Failed"}
    return re.sub(r"[-_]?\d*$", "", path.stem), f"Lauf {path.stem}", failed, not results


def collect(folder):
    runs = defaultdict(int)
    aborted = []
    red = defaultdict(list)      # (Bereich, Test) → [(Start, Meldung)]
    files = [(p, read_karma) for p in sorted(folder.rglob("karma-*.json"))]
    files += [(p, read_trx) for p in sorted(folder.rglob("*.trx"))]
    for path, read in files:
        try:
            area, start, failed, broken = read(path)
        except (ValueError, KeyError, AttributeError, ET.ParseError):
            aborted.append(f"{path.name}: nicht lesbar")
            continue
        runs[area] += 1
        if broken:
            aborted.append(f"{area}, {start}")
        for test, message in failed.items():
            red[(area, test)].append((start, message))
    return runs, aborted, red


def cell(text):
    return re.sub(r"\s+", " ", text).replace("|", "\\|").replace("<", "&lt;")[:300]


def report(runs, aborted, red):
    lines = ["## Zufällig ausfallende Tests", ""]
    lines.append("Läufe: " + ", ".join(f"{area} {n}" for area, n in sorted(runs.items())) if runs else "Keine Läufe.")
    if red:
        lines += ["", "| Bereich | Test | rot | Startwert / Lauf | Meldung |", "|---|---|---|---|---|"]
        for (area, test), hits in sorted(red.items(), key=lambda x: (-len(x[1]), x[0])):
            lines.append(f"| {area} | {cell(test)} | {len(hits)} von {runs[area]} | "
                         f"{cell('; '.join(h[0] for h in hits))} | {cell(hits[0][1])} |")
        lines += ["", "In jedem Lauf rot heißt: nicht zufällig, sondern kaputt. Oberfläche wiederholen: "
                  "`KARMA_SEED=<Startwert> npx ng test <Projekt> --watch=false`, verzögert dazu `KARMA_DELAY_MS=<ms>`."]
    elif runs:
        lines += ["", "Kein Test war rot."]
    if aborted:
        lines += ["", "Abgebrochen, ohne verlässliches Ergebnis:", ""] + [f"- {cell(a)}" for a in aborted]
    return "\n".join(lines) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("folder", type=Path)
    ap.add_argument("--summary", type=Path)
    args = ap.parse_args(argv)
    runs, aborted, red = collect(args.folder)
    text = report(runs, aborted, red)
    print(text)
    if args.summary:
        with args.summary.open("a", encoding="utf-8") as f:
            f.write(text)
    if not runs and not aborted:
        return 2
    return 1 if red or aborted else 0


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
