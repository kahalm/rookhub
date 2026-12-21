#!/usr/bin/env python3
"""Sortiert die automatischen Befunde eines UI-Sweep-Laufs, BEVOR ein Modell Bilder ansieht.

Aufruf: triage.py <lauf-ordner> [--api-log <datei>] [--fold-tolerance 2]
Schreibt <lauf>/review/triage.json und gibt eine kurze Übersicht aus. Blöcke, in Vorrang-Reihenfolge:
  1. server   — Antworten 5xx (echte Fehler im Backend, die sonst nur nebenbei auffallen). Dazu
                Exceptions aus dem API-Protokoll (--api-log: `docker logs --since <laufbeginn> <api-container>` als Datei), gruppiert nach Stelle im Code.
  2. client   — Seitenfehler (`error`), Konsolenfehler, Antworten 4xx (ohne die im Katalog erwarteten).
  3. werkzeug — state-step / state-missed / fold-main-missing / not-ready („noch geladen“: Foto vor fertiger Seite,
                Hülle unübersetzt oder router-outlet leer): veraltete Prüfschritte, Selektoren oder Wartezeiten im Sweep,
                KEINE Design-Funde (gehen nicht an Sonnet/Opus, sondern als Pflegeliste an den User).
  4. falz-knapp — fold-lead höchstens <tolerance> Prozentpunkte über der Grenze: gebündelt als ein Punkt.
  5. design   — alle übrigen automatischen Befunde (Overflow, abgeschnitten, Schlüssel, Falz deutlich drüber …).
select.py wendet eigene, gleichartige Filter an, damit Block 3 und 4 nicht an die Modelle gehen.
"""
import collections, json, os, re, sys

if len(sys.argv) < 2 or {'-h', '--help'} & set(sys.argv[1:]):
    print(__doc__)
    sys.exit(0 if len(sys.argv) > 1 else 2)

run = sys.argv[1].rstrip('/')
tol = float(sys.argv[sys.argv.index('--fold-tolerance') + 1]) if '--fold-tolerance' in sys.argv else 2.0
api_log = sys.argv[sys.argv.index('--api-log') + 1] if '--api-log' in sys.argv else None
rep = json.load(open(os.path.join(run, 'report.json')))

TOOL_KINDS = {'state-step', 'state-missed', 'fold-main-missing', 'not-ready'}
LEAD_RE = re.compile(r'=\s*(\d+)\s*%.*höchstens\s*(\d+)\s*%')


def shot_ref(s):
    return {'id': s.get('id'), 'auth': s.get('auth'), 'viewport': s.get('viewport'), 'theme': s.get('theme'),
            'file': s.get('file')}


def status_of(req):
    m = re.search(r'→\s*(\d{3})', str(req))
    return int(m.group(1)) if m else None


blocks = {k: collections.defaultdict(list) for k in ('server', 'client', 'werkzeug', 'falz-knapp', 'design')}
for s in rep['shots']:
    ref = shot_ref(s)
    for q in s.get('failedRequests') or []:
        if 'ERR_ABORTED' in str(q):
            continue
        st = status_of(q)
        head, _, tail = str(q).partition('→')
        head = re.sub(r'[?&]t=[^& ]+', '', head)
        head = re.sub(r'/[A-Za-z0-9_-]{30,}', '/…', head)        # Zugriffs-Token im Pfad (z. B. /epub/<token>/…)
        head = re.sub(r'(?<=[/=,])\d+', '#', head)               # Ids in Pfad und Abfrage
        key = (head.strip() + (' → ' + tail.strip() if tail else ''))[:140]
        blocks['server' if st and st >= 500 else 'client'][key].append(ref)
    if s.get('error'):
        blocks['client']['Seitenfehler: ' + str(s['error'])[:120]].append(ref)
    for c in s.get('console') or []:
        if 'Failed to load resource' in c:
            continue  # steht schon als Anfrage da
        blocks['client']['Konsole: ' + c[:120]].append(ref)
    for f in s.get('findings') or []:
        if f.get('level') == 'hint':
            continue
        kind, detail = f['kind'], f.get('detail', '')
        if kind in TOOL_KINDS:
            blocks['werkzeug'][f'{kind}: {s.get("id")}: {detail[:110]}'].append(ref)
        elif kind == 'fold-lead' and (m := LEAD_RE.search(detail)) and int(m.group(1)) - int(m.group(2)) <= tol:
            blocks['falz-knapp'][s.get('id')].append(ref | {'detail': detail})
        else:
            blocks['design'][f'{kind}: {s.get("id")}'].append(ref | {'detail': detail[:160]})

exceptions = collections.Counter()
if api_log and os.path.exists(api_log):
    text = open(api_log, errors='replace').read()
    for m in re.finditer(r'(\w+(?:\.\w+)*Exception)[^\n]*\n((?:\s+at [^\n]+\n){1,12})', text):
        where = next((ln.strip() for ln in m.group(2).splitlines() if 'RookHub.Api' in ln), m.group(2).splitlines()[0].strip())
        exceptions[(m.group(1), where[:200])] += 1

out = {k: [{'key': key, 'count': len(v), 'shots': v[:6]} for key, v in sorted(d.items(), key=lambda kv: -len(kv[1]))]
       for k, d in blocks.items()}
out['apiExceptions'] = [{'exception': e, 'where': w, 'count': n} for (e, w), n in exceptions.most_common()]
os.makedirs(os.path.join(run, 'review'), exist_ok=True)
json.dump(out, open(os.path.join(run, 'review', 'triage.json'), 'w'), ensure_ascii=False, indent=1)

print(f'Lauf {os.path.basename(run)}: {len(rep["shots"])} Aufnahmen')
for name, label in (('server', '1 Server (5xx) — VORRANG'), ('client', '2 Client/4xx'), ('werkzeug', '3 Werkzeug (keine Design-Funde)'),
                    ('falz-knapp', f'4 Falz knapp (≤ {tol:g} %-Punkte drüber)'), ('design', '5 Design-Kandidaten (automatisch)')):
    rows = out[name]
    print(f'\n## {label}: {len(rows)} Punkte, {sum(r["count"] for r in rows)} Aufnahmen')
    for r in rows[:12]:
        print(f'  {r["count"]:4}  {r["key"]}')
if out['apiExceptions']:
    print('\n## API-Exceptions im Laufzeitraum')
    for e in out['apiExceptions'][:10]:
        print(f'  {e["count"]:4}  {e["exception"]} @ {e["where"]}')
