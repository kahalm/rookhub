#!/usr/bin/env python3
"""Wählt aus einem UI-Sweep-Lauf die Aufnahmen, die ein Modell ansehen soll, und teilt sie in Pakete.

Aufruf: select.py <lauf-ordner> [--size 12] [--all] [--verdichtet] [--dry] [--fold-tolerance 2]
  - Standard: nur Aufnahmen mit diff.status new/changed ODER automatischen Befunden (findings/failedRequests).
    Unveränderte (same) gegenüber der Basis sieht kein Modell noch einmal an.
  - Zusätzlich JEDE Aufnahme, deren Name (Oberfläche__Route__Konto__Breite__Design[__Sprache]) noch nie gesichtet
    wurde (Liste $UI_REVIEW_DIR/screened.json, Vorgabe .ui-review/ im Repo; fortgeschrieben von merge.py). Grund: eine Basis kann selbst
    ungesichtet sein (11.10.: 72 neue Routen galten als „same“, weil der Basis-Lauf nie angesehen wurde).
  - --all: alle Aufnahmen (z. B. beim ersten Lauf gegen ein neues DESIGN.md).
  - --verdichtet: je Route+Zustand höchstens mobile+laptop × dunkel+hell mit EINER Rolle (user > admin > anon >
    trainer > empty); bei ganz neuen Routen (alle Bilder new) alle Rollen dieser vier Zellen. Bilder mit automatischen
    Befunden bleiben immer drin. Für Läufe, in denen der Pixelvergleich überwiegend Daten statt Design anschlägt
    (10.11.2026: anderes Puzzle, Buchliste, Engine-Linien → 2 882 → 640). Entscheidet der User (Kosten gegen Abdeckung).
  - --dry: nur die Zahlen ausgeben, batches.json nicht schreiben.
Schreibt <lauf>/review/batches.json: [{ "batch": n, "app": ..., "shots": [{file, abs, more, app, path, auth, viewport, theme, lang, findings, diff}] }]
  - more: nur bei Läufen mit --ui-scale ≠ 100 (Boox) gefüllt — „Erster Blick“ und die Streifen in voller Auflösung;
    das Ganzseiten-Bild (abs) ist dort halb so groß und bei etwa jeder fünften Seite unterhalb der ersten Fensterhöhe leer.
Pakete sind je Oberfläche getrennt (eine Oberfläche = ein Satz Bereichsregeln im Prompt).
"""
import json, os, re, sys

if len(sys.argv) < 2 or {'-h', '--help'} & set(sys.argv[1:]):
    print(__doc__)
    sys.exit(0 if len(sys.argv) > 1 else 2)

run = sys.argv[1].rstrip('/')
size = int(sys.argv[sys.argv.index('--size') + 1]) if '--size' in sys.argv else 12
take_all = '--all' in sys.argv
condensed = '--verdichtet' in sys.argv
dry = '--dry' in sys.argv
rep = json.load(open(os.path.join(run, 'report.json')))
# Lauf mit --ui-scale ≠ 100 (Boox): das Ganzseiten-Bild ist dort halb so groß und teils unten leer — gesichtet werden
# zusätzlich „Erster Blick“ und die Streifen (Feld more).
SCALED = (rep.get('matrix') or {}).get('uiScale', 100) != 100
TOOL_KINDS = {'state-step', 'state-missed', 'fold-main-missing'}
TOL = float(sys.argv[sys.argv.index('--fold-tolerance') + 1]) if '--fold-tolerance' in sys.argv else 2.0
AXIS = re.compile(r'^(anon|user|admin|empty|trainer|mobile|tablet|laptop|wide|ultrawide|boox|dark|light|eink|s\d+|[a-z]{2})$')
PRIO = {'user': 0, 'admin': 1, 'anon': 2, 'trainer': 3, 'empty': 4}


def marginal_lead(f):
    m = f['kind'] == 'fold-lead' and re.search(r'=\s*(\d+)\s*%.*höchstens\s*(\d+)\s*%', f.get('detail', ''))
    return bool(m) and int(m.group(1)) - int(m.group(2)) <= TOL


def group_key(file):
    """Oberfläche__Route[--Zustand] ohne die Achsen Konto/Breite/Design/Skalierung/Sprache (gilt für echte wie nachgebaute Berichte)."""
    parts = os.path.basename(file)[:-4].split('__')
    while len(parts) > 2 and AXIS.match(parts[-1]):
        parts.pop()
    return '__'.join(parts)


# Prüfordner: UI_REVIEW_DIR, sonst .ui-review/ im Repo (steht in .gitignore)
REVIEW_DIR = os.path.expanduser(os.environ.get('UI_REVIEW_DIR')
                                or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '.ui-review'))
LEDGER = os.path.join(REVIEW_DIR, 'screened.json')
seen = set(json.load(open(LEDGER))) if os.path.exists(LEDGER) else set()
picked = []
unseen = 0
for s in rep['shots']:
    st = (s.get('diff') or {}).get('status')
    # Werkzeug-Befunde (veraltete Prüfschritte/Selektoren) und knappe Falz-Befunde sind keine Gründe, ein Bild einem
    # Modell zu zeigen — triage.py listet sie gesondert (Pflegeliste bzw. ein gebündelter Punkt).
    auto = [f for f in (s.get('findings') or []) if f.get('level') != 'hint' and f['kind'] not in TOOL_KINDS
            and not marginal_lead(f)] + [q for q in (s.get('failedRequests') or []) if 'ERR_ABORTED' not in str(q)]
    never = os.path.basename(s['file']) not in seen
    unseen += never
    if take_all or st in ('new', 'changed') or auto or never:
        picked.append({k: s.get(k) for k in ('file', 'app', 'path', 'auth', 'viewport', 'theme', 'lang', 'findings', 'diff')}
                      | {'abs': os.path.join(run, s['file']), 'failedRequests': s.get('failedRequests') or [], '_auto': bool(auto),
                         'more': [os.path.join(run, x) for x in [s.get('firstShot')] + (s.get('strips') or []) if x] if SCALED else []})
before = len(picked)
if condensed and not take_all:
    keep = [p for p in picked if p['_auto']]
    groups = {}
    for p in picked:
        if not p['_auto']:
            groups.setdefault(group_key(p['file']), []).append(p)
    for rs in groups.values():
        isnew = all((r.get('diff') or {}).get('status') == 'new' for r in rs)
        for vp in ('mobile', 'laptop'):
            for th in ('dark', 'light'):
                cell = [r for r in rs if r['viewport'] == vp and r['theme'] == th]
                if cell:
                    keep += cell if isnew else [min(cell, key=lambda r: PRIO.get(r['auth'], 9))]
    picked = keep
for p in picked:
    p.pop('_auto', None)
by_app = {}
for p in picked:
    by_app.setdefault(p['app'], []).append(p)
batches, n = [], 0
for app, shots in sorted(by_app.items()):
    for i in range(0, len(shots), size):
        n += 1
        batches.append({'batch': n, 'app': app, 'shots': shots[i:i + size]})
if not dry:
    os.makedirs(os.path.join(run, 'review'), exist_ok=True)
    json.dump(batches, open(os.path.join(run, 'review', 'batches.json'), 'w'), ensure_ascii=False, indent=1)
print(f"{len(rep['shots'])} Aufnahmen, {unseen} davon nie gesichtet, {len(picked)} zur Durchsicht"
      + (f" (verdichtet aus {before})" if condensed else '') + f", {len(batches)} Pakete (je ≤ {size}) — "
      + ', '.join(f'{a}: {len(s)}' for a, s in sorted(by_app.items())) + (' [nur Zahlen, nichts geschrieben]' if dry else ''))
