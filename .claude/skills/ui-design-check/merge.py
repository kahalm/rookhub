#!/usr/bin/env python3
"""Führt die Sichtungs-Ergebnisse (<lauf>/review/screen-*.json) zusammen und fasst gleiche Funde zusammen.

Aufruf: merge.py <lauf-ordner>
Gleich = gleiche Oberfläche + gleicher Schlüssel `key` (vom Sichter vergeben, kurz-kebab, beschreibt das Problem,
nicht die Seite) — die weiteren Aufnahmen landen in `alsoIn`. Schreibt <lauf>/review/candidates.json, sortiert nach Schwere, und trägt alle Aufnahmen aus
<lauf>/review/batches*.json in $UI_REVIEW_DIR/screened.json ein (Vorgabe .ui-review/ im Repo;
gesichtet = einmal von einem Modell angesehen).
"""
import json, glob, os, sys

if len(sys.argv) < 2 or {'-h', '--help'} & set(sys.argv[1:]):
    print(__doc__)
    sys.exit(0 if len(sys.argv) > 1 else 2)

run = sys.argv[1].rstrip('/')
cands = {}
for f in sorted(glob.glob(os.path.join(run, 'review', 'screen-*.json'))):
    for c in json.load(open(f)):
        k = (c.get('app'), c.get('key'))
        if k in cands:
            cands[k].setdefault('alsoIn', []).append(os.path.basename(c['file']))
        else:
            c['file'] = os.path.basename(c['file'])
            cands[k] = c
sev = {'hoch': 0, 'mittel': 1, 'niedrig': 2}
out = sorted(cands.values(), key=lambda c: (sev.get(c.get('severity'), 3), c.get('app', ''), c.get('key', '')))
json.dump(out, open(os.path.join(run, 'review', 'candidates.json'), 'w'), ensure_ascii=False, indent=1)
print(f'{len(out)} Kandidaten ({sum(1 for c in out if c.get("severity") == "hoch")} hoch)')

# Prüfordner: UI_REVIEW_DIR, sonst .ui-review/ im Repo (steht in .gitignore)
REVIEW_DIR = os.path.expanduser(os.environ.get('UI_REVIEW_DIR')
                                or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '.ui-review'))
os.makedirs(REVIEW_DIR, exist_ok=True)
LEDGER = os.path.join(REVIEW_DIR, 'screened.json')
seen = set(json.load(open(LEDGER))) if os.path.exists(LEDGER) else set()
before = len(seen)
for f in glob.glob(os.path.join(run, 'review', 'batches*.json')):
    for b in json.load(open(f)):
        seen.update(os.path.basename(s['file']) for s in b['shots'])
json.dump(sorted(seen), open(LEDGER, 'w'), ensure_ascii=False, indent=0)
print(f'gesichtet-Liste: {before} → {len(seen)} Aufnahmen')
