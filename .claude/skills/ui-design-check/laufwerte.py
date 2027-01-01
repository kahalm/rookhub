#!/usr/bin/env python3
"""Liest Ergebnisse eines UI-Sweep-Laufs für selbstpruefung.sh und basislauf.sh (report.json + review/triage.json).

  laufwerte.py bloecke <lauf>                          Blöcke 1 bis 3 als Zahlen und Punkte, 4 und 5 als Zahlen.
                                                       Exitcode 0 = Blöcke 1 bis 3 leer, 1 = nicht leer, 3 = keine Aufnahme
  laufwerte.py tabelle <lauf> [<vorher-lauf> …]        je Aufnahme Vergleich, Nachher- und Vorher-Bild (TSV), ganz auch in
                                                       <lauf>/review/selbstpruefung.tsv
  laufwerte.py routen <lauf> <ids,…>                   Exitcode 1 und ihre Namen, wenn es von verlangten Routen keine Aufnahme gibt
  laufwerte.py umfang <prüfordner> <runs-ordner>       „voll“, wenn die bisherige Basis ein voller Lauf ist, sonst leer
  laufwerte.py basis <lauf> <prüfordner> [--probe]     Lauf als neue Basis eintragen, wenn er einen Bericht hat,
                                                       Block 1 (Server) und 2 (Client) leer sind und er nicht weniger
                                                       Umfang hat als die bisherige; der alte Wert kommt nach
                                                       baseline-run.vorher. --probe: eine vorhandene Basis bleibt stehen.
                                                       Exitcode 0 = eingetragen, 1 = nicht; der Grund steht auf der Konsole
  laufwerte.py status <datei> [--neu] <feld>=<text> …  Felder der Statusdatei setzen; <feld>:=<json> setzt einen JSON-Wert,
                                                       <feld>+=<text> hängt an eine Liste an; --neu verwirft den alten Inhalt
  laufwerte.py status-lauf <datei> <art> <lauf> <rc>   Ergebnis eines Laufs in die Statusdatei schreiben
  laufwerte.py art <lauf>                              „boox“, „en“ oder „haupt“, nach der Matrix im Bericht
  laufwerte.py entsichten <datei> <art> <lauf> <true|false> [<nachprüflauf> …]
                                                       Bildvergleich des Basislaufs auszählen und in die Statusdatei schreiben.
                                                       true (Basis eingetragen): neue und geänderte Aufnahmen, die in
                                                       keinem Nachprüflauf gesichtet wurden, aus screened.json neben der
                                                       Statusdatei nehmen (Stand davor: screened.json.vorher)
  laufwerte.py fortsetzung <datei> <feld>=<text> …     Verhältnis zum vorigen Basislauf laut Statusdatei: „weiter“ (derselbe
                                                       Auftrag, abgebrochen oder unvollständig: fertige Läufe gelten), „neu“ (Dev zeigt seither
                                                       einen anderen Stand: nichts fortsetzen), sonst „offen“
  laufwerte.py fertig <datei> <art>                    Ordnername eines schon ausgewerteten Laufs (sonst leer)
  laufwerte.py feld <datei> <feld>                     ein Feld der Statusdatei
  laufwerte.py gescheitert <datei>                     Arten der Läufe ohne auswertbaren Bericht
  laufwerte.py kurz <datei>                            Statusdatei lesbar ausgeben; warnt, wenn der letzte Durchgang (Version in
                                                       letzter-durchgang daneben) noch keinen Basislauf hatte
"""
import glob
import json
import os
import re
import shutil
import sys

BLOECKE = [('server', '1 Server'), ('client', '2 Client'), ('werkzeug', '3 Werkzeug'),
           ('falz-knapp', '4 Falz knapp'), ('design', '5 Design')]
MAX_ZEILEN = 200
# Pfade, hinter denen ein Zugriffs-Token steht (API und Oberflächen).
TEILEN_PFAD = (r'(/(?:analysis-rooms|analysis/room|engine-shares|shares?|shared|shared-line|anon|views|epub|year|live|partie|league/s|s-game'
               r'|s-club-game|s|g|ga|cg|l|lp|tl|r|w)/)([^/?\s"\')]+)')


def laden(pfad):
    try:
        with open(pfad, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def schreiben(pfad, text):
    """Erst daneben, dann umbenennen: ein Abbruch hinterlässt keine halbe Datei."""
    with open(pfad + '.neu', 'w', encoding='utf-8') as f:
        f.write(text)
    os.replace(pfad + '.neu', pfad)


def ohne_token(text):
    """Zugriffs-Token aus einem Punkt nehmen: jeder Abfragewert, in Adressen der Abschnitt hinter einem Teilen-Pfad und jeder
    aus Ziffern und Buchstaben gemischte ab 8 Zeichen (Raum-Token haben 10), sonst lange Zeichenfolgen."""
    text = re.sub(r'([?&][^=&\s"]+=)[^&\s"]+', r'\1…', text)
    text = re.sub(TEILEN_PFAD, lambda m: m.group(0) if m.group(2) == '#' else m.group(1) + '…', text)
    text = re.sub(r'(?<=/)(?=[A-Za-z_-]*[0-9#])(?=[0-9#_-]*[A-Za-z])[A-Za-z0-9#_-]{8,}(?=[/?\s"\')]|$)', '…', text)

    def maske(m):
        w = m.group(0)
        if re.match(r'(rookhub|turnier|kidhub|leaguehub|clubhub)__', w):
            return w   # Katalog-Id, kein Token
        hex_wert = re.fullmatch(r'[0-9a-fA-F-]+', w)
        gemischt = re.search(r'[A-Z]', w) and re.search(r'[a-z]', w)
        return '…' if re.search(r'[0-9]', w) and (hex_wert or gemischt) else w
    return re.sub(r'[A-Za-z0-9_-]{20,}', maske, text)


def bloecke(lauf):
    """Aufnahmen, Zahlen und Punkte eines Laufs oder None ohne Bericht bzw. ohne Sortierung."""
    rep, tri = laden(os.path.join(lauf, 'report.json')), laden(os.path.join(lauf, 'review', 'triage.json'))
    if rep is None or tri is None:
        return None
    punkte = {k: [f'{r["count"]}x {ohne_token(r["key"])}' for r in tri.get(k, [])] for k, _ in BLOECKE}
    punkte['server'] += [f'{e["count"]}x {e["exception"]} @ {ohne_token(e["where"])}' for e in tri.get('apiExceptions', [])]
    return {'aufnahmen': len(rep['shots']), 'zahlen': {k: len(punkte[k]) for k, _ in BLOECKE},
            'punkte': {k: punkte[k] for k in ('server', 'client', 'werkzeug')},
            'nicht_aufloesbar': len(rep.get('unresolved') or []), 'ohne_daten': rep.get('noDataSkipped') or 0}


def kleiner_als_basis(lauf, ordner):
    """Was der bisherigen Basis gegenüber fehlt (Text), None = nichts oder nicht vergleichbar."""
    neu = (laden(os.path.join(lauf, 'report.json')) or {}).get('matrix') or {}
    alt = basis_matrix(ordner, os.path.dirname(os.path.abspath(lauf)))
    fehlt = [f'{k}: {", ".join(x for x in alt[k] if x not in neu[k])}' for k in ('viewport', 'theme', 'lang', 'auth')
             if k in alt and k in neu and set(alt[k]) - set(neu[k])]
    return '; '.join(fehlt) or None


def basis_matrix(ordner, laeufe):
    try:
        with open(os.path.join(ordner, 'baseline-run'), encoding='utf-8') as f:
            name = f.read().strip()
    except OSError:
        return {}
    return (laden(os.path.join(laeufe, name, 'report.json')) or {}).get('matrix') or {}


def routen(lauf, ids):
    """Jede verlangte Id braucht mindestens eine Aufnahme; gleiche Regel wie --route im Sweep."""
    rep = laden(os.path.join(lauf, 'report.json')) or {}
    fehlt = [i for i in (x.strip() for x in ids.split(',')) if i
             and not any(i in (s.get('id') or '') or i in (s.get('path') or '') for s in rep.get('shots', []))]
    for i in fehlt:
        print(f'KEINE Aufnahme von „{i}“, also NICHT geprüft (Id vertippt oder umbenannt, Testdaten fehlen, oder nur für '
              'das leere bzw. das Trainer-Konto: dann mit --global).')
    return 1 if fehlt else 0


def grund_gegen_basis(lauf):
    """None = der Lauf darf Basis werden, sonst der Grund dagegen."""
    rep = laden(os.path.join(lauf, 'report.json')) if lauf else None
    if rep is None:
        return 'Der Hauptlauf hat keinen Bericht (report.json fehlt).'
    if not rep.get('shots'):
        return 'Der Hauptlauf hat keine Aufnahmen.'
    if rep.get('reconstructed'):
        return 'Der Bericht ist nur nachgebaut, automatische Befunde fehlen.'
    b = bloecke(lauf)
    if b is None:
        return 'Die Befunde des Hauptlaufs sind nicht sortiert (review/triage.json fehlt).'
    voll = [f'Block {name}: {b["zahlen"][k]}' for k, name in BLOECKE[:2] if b['zahlen'][k]]
    return f'Nicht leer: {", ".join(voll)}.' if voll else None


def basis(lauf, ordner, probe):
    grund = grund_gegen_basis(lauf)
    datei = os.path.join(ordner, 'baseline-run')
    name = os.path.basename(lauf.rstrip('/'))
    if grund is None and probe and os.path.exists(datei):
        grund = 'Probelauf mit --route: eine vorhandene Basis wird nicht ersetzt.'
    if grund is None and (fehlt := kleiner_als_basis(lauf, ordner)):
        grund = f'Der Lauf hat weniger Umfang als die bisherige Basis (es fehlen {fehlt}).'
    if grund:
        print(grund)
        return 1
    if os.path.exists(datei):
        with open(datei, encoding='utf-8') as f:
            alt = f.read().strip()
        if alt != name:
            shutil.copyfile(datei, datei + '.vorher')
    schreiben(datei, name + '\n')
    print(f'Basis ist jetzt {name}.')
    return 0


def zeige_bloecke(lauf):
    b = bloecke(lauf)
    if b is None:
        print('Kein Bericht oder keine Sortierung.')
        return 3
    print(f'Lauf {os.path.basename(lauf)}: {b["aufnahmen"]} Aufnahmen')
    for k, name in BLOECKE:
        print(f'  Block {name}: {b["zahlen"][k]}')
        for p in b['punkte'].get(k, []):
            print(f'    {p}')
    if b['nicht_aufloesbar']:
        print(f'  Nicht auflösbar, also NICHT geprüft (Testdaten fehlen): {b["nicht_aufloesbar"]}')
        for u in laden(os.path.join(lauf, 'report.json'))['unresolved']:
            print(f'    {u["id"]}: {", ".join(u.get("missing") or [])}')
    if b['ohne_daten']:
        print(f'  Ohne eigene Daten des Kontos ausgelassen: {b["ohne_daten"]}')
    if not b['aufnahmen']:
        return 3
    return 1 if any(b['punkte'].values()) else 0


def tabelle(lauf, vorher):
    rep = laden(os.path.join(lauf, 'report.json'))
    # Mit --ui-scale (Boox) ist die Ganzseite halb so groß und teils unten leer: Erster Blick und Streifen dazu.
    skaliert = (rep.get('matrix') or {}).get('uiScale', 100) != 100
    zeilen = []
    for s in rep['shots']:
        alte = [os.path.join(v, 'shots', os.path.basename(s['file'])) for v in vorher]
        alt = next((p for p in alte if os.path.exists(p)), '-')
        d = s.get('diff') or {}
        anteil = '' if d.get('ratio') is None else f' {d["ratio"] * 100:.2f} %'
        mehr = [os.path.join(lauf, x) for x in [s.get('firstShot')] + (s.get('strips') or []) if x] if skaliert else []
        zeile = '\t'.join([d.get('status', '-') + anteil, os.path.join(lauf, s['file']), alt] + mehr)
        zeilen.append((d.get('status') == 'same', zeile))
    zeilen.sort(key=lambda z: z[0])   # Unverändertes ans Ende
    kopf = 'Vergleich\tNachher\tVorher' + ('\tErster Blick und Streifen' if skaliert else '')
    datei = os.path.join(lauf, 'review', 'selbstpruefung.tsv')
    schreiben(datei, '\n'.join([kopf] + [z for _, z in zeilen]) + '\n')
    print('\n'.join([kopf] + [z for _, z in zeilen[:MAX_ZEILEN]]))
    if len(zeilen) > MAX_ZEILEN:
        print(f'… {len(zeilen) - MAX_ZEILEN} weitere Zeilen in {datei}')
    return 0


def status(datei, felder):
    # „--neu“ beginnt leer, in EINEM Schreibvorgang: wer nebenher liest, findet die Datei immer vor.
    neu = felder[:1] == ['--neu']
    d = {} if neu else laden(datei) or {}
    for f in felder[1:] if neu else felder:
        k, _, v = f.partition('=')
        if k.endswith(':'):
            d[k[:-1]] = json.loads(v)
        elif k.endswith('+'):
            d[k[:-1]] = d.get(k[:-1], []) + [v]
        else:
            d[k] = v
    schreiben(datei, json.dumps(d, ensure_ascii=False, indent=1) + '\n')
    return 0


def status_lauf(datei, art, lauf, rc):
    d = laden(datei) or {}
    b = bloecke(lauf) if lauf else None
    eintrag = {'art': art, 'ordner': os.path.basename(lauf.rstrip('/')) or None, 'exitcode': int(rc),
               'aufnahmen': b and b['aufnahmen'], 'bloecke': b and b['zahlen'], 'punkte': b and b['punkte'],
               'nicht_aufloesbar': b and b['nicht_aufloesbar']}
    d['laeufe'] = [x for x in d.get('laeufe', []) if x['art'] != art] + [eintrag]
    if b is None:
        d['unvollstaendig'] = True
        d['hinweise'] = d.get('hinweise', []) + [f'Lauf {art} ist gescheitert (Exitcode {rc}), derselbe Aufruf holt ihn nach.']
    schreiben(datei, json.dumps(d, ensure_ascii=False, indent=1) + '\n')
    return 0


def art_des_laufs(lauf):
    m = (laden(os.path.join(lauf, 'report.json')) or {}).get('matrix') or {}
    if 'boox' in m.get('viewport', []):
        return 'boox'
    return 'en' if 'en' in m.get('lang', []) else 'haupt'


def gesichtet(laeufe):
    """Namen aller Aufnahmen aus den Paketen dieser Läufe, in der Form von merge.py und select.py."""
    return {os.path.basename(s['file']) for lauf in laeufe
            for p in glob.glob(os.path.join(glob.escape(lauf), 'review', 'batches*.json'))
            for b in laden(p) or [] for s in b['shots']}


def entsichten(datei, art, lauf, eingetragen, nachgeprueft):
    d = laden(datei) or {}
    eintrag = next(x for x in d['laeufe'] if x['art'] == art)
    if (eintrag.get('bildvergleich') or {}).get('vorgemerkt') is not None:
        return 0   # schon erledigt, der Basislauf wird nur fortgesetzt
    rep = laden(os.path.join(lauf, 'report.json')) or {}
    stand = {os.path.basename(s['file']): (s.get('diff') or {}).get('status') for s in rep.get('shots', []) if s.get('file')}

    def ohne(grund):
        return status(datei, [f'hinweise+=Lauf {art}: {grund}, für den nächsten Durchgang ist nichts vorgemerkt.'])

    if not rep.get('comparedWith'):
        return ohne('ohne Bildvergleich (kein Fundlauf dieser Art)')
    if not stand or None in stand.values():
        return ohne(f'der Bildvergleich mit {rep["comparedWith"]} ist nicht vollständig')
    anders = {n for n, s in stand.items() if s != 'same'}
    offen = anders - gesichtet(nachgeprueft)
    werte = list(stand.values())
    eintrag['bildvergleich'] = {'mit': rep['comparedWith'], **{k: werte.count(k) for k in ('new', 'changed', 'same')},
                                'nachgesichtet': len(anders) - len(offen), 'vorgemerkt': None}
    if eingetragen:
        liste = os.path.join(os.path.dirname(os.path.abspath(datei)), 'screened.json')
        alt = laden(liste) if os.path.exists(liste) else []
        if not isinstance(alt, list):
            print('screened.json ist nicht lesbar.', file=sys.stderr)
            return 1
        if offen & set(alt):
            # Eine Sicherung je Basislauf, vor dem ersten Entfernen: sie zeigt den Stand vor allen seinen Läufen.
            if not d.get('sicherung'):
                shutil.copyfile(liste, liste + '.vorher')
                d['sicherung'] = 'screened.json.vorher'
                status(datei, ['sicherung=' + d['sicherung']])
            schreiben(liste, json.dumps([n for n in alt if n not in offen], ensure_ascii=False, indent=0))
        eintrag['bildvergleich']['vorgemerkt'] = len(offen)
    schreiben(datei, json.dumps(d, ensure_ascii=False, indent=1) + '\n')
    return 0


def fortsetzung(datei, felder):
    d = laden(datei)
    soll = dict(f.split('=', 1) for f in felder)
    if not d or d.get('name') != soll.get('name'):
        return 'offen'
    if 'dev_version' in soll and d.get('dev_version') and d['dev_version'] != soll['dev_version']:
        return 'neu'
    offen = d.get('beendet') is None or d.get('unvollstaendig')
    return 'weiter' if offen and all(d.get(k) == v for k, v in soll.items()) else 'offen'


def zahlen_aus(version):
    return [int(x) for x in re.findall(r'\d+', version or '')]


def fertig(datei, art):
    return next((x['ordner'] for x in (laden(datei) or {}).get('laeufe', []) if x['art'] == art and x['bloecke']), '')


def kurz(datei):
    d = laden(datei)
    letzter = os.path.join(os.path.dirname(os.path.abspath(datei)), 'letzter-durchgang')
    if os.path.exists(letzter):
        with open(letzter, encoding='utf-8') as f:
            soll = f.read().strip()
        if zahlen_aus(soll) > zahlen_aus((d or {}).get('version')):
            print(f'ACHTUNG: Der letzte Durchgang endete mit {soll}, dafür gab es noch keinen Basislauf.')
    if d is None:
        print('Kein Basislauf verzeichnet.')
        return 0
    if d.get('wartet_auf'):
        print(f'ACHTUNG: Ein Basislauf wartet auf Dev oder wurde dabei beendet: {d["wartet_auf"]}. Darunter der Lauf davor.')
        if not d.get('version'):
            return 0
    print(f'Basislauf {d.get("version")}, begonnen {d.get("begonnen")}, beendet {d.get("beendet")}')
    for x in d.get('laeufe', []):
        if not x['bloecke']:
            print(f'  {x["art"]}: gescheitert, kein auswertbarer Bericht (Exitcode {x["exitcode"]})')
            continue
        zahlen = ' / '.join(str(x['bloecke'][k]) for k, _ in BLOECKE)
        print(f'  {x["art"]}: {x["ordner"]}, {x["aufnahmen"]} Aufnahmen, Blöcke 1 bis 5: {zahlen}')
        if v := x.get('bildvergleich'):
            print(f'    Bildvergleich mit {v["mit"]}: {v["new"]} neu, {v["changed"]} geändert, {v["same"]} gleich; '
                  f'von den neuen und geänderten sind {v["nachgesichtet"]} schon nachgesichtet, '
                  + ('vorgemerkt wird nichts, weil die Basis nicht eingetragen ist.' if v['vorgemerkt'] is None
                     else f'{v["vorgemerkt"]} für den nächsten Durchgang vorgemerkt.'))
        for k, name in BLOECKE[:3]:
            for p in x['punkte'][k]:
                print(f'    Block {name}: {p}')
    for h in d.get('hinweise', []):
        print(f'  Hinweis: {h}')
    print(f'  Basis eingetragen: {"ja" if d.get("eingetragen") else "NEIN"}. {d.get("grund") or ""}'.rstrip())
    return 0


def main(a):
    if not a or a[0] in ('-h', '--help'):
        print(__doc__)
        return 0 if a else 2
    befehl, rest = a[0], a[1:]
    if befehl == 'bloecke' and len(rest) == 1:
        return zeige_bloecke(rest[0])
    if befehl == 'tabelle' and rest:
        return tabelle(rest[0], rest[1:])
    if befehl == 'routen' and len(rest) == 2:
        return routen(*rest)
    if befehl == 'umfang' and len(rest) == 2:
        print('voll' if {'empty', 'trainer'} & set(basis_matrix(*rest).get('auth', [])) else '')
        return 0
    if befehl == 'basis' and len(rest) in (2, 3):
        return basis(rest[0], rest[1], '--probe' in rest[2:])
    if befehl == 'status' and rest:
        return status(rest[0], rest[1:])
    if befehl == 'status-lauf' and len(rest) == 4:
        return status_lauf(*rest)
    if befehl == 'art' and len(rest) == 1:
        print(art_des_laufs(rest[0]))
        return 0
    if befehl == 'entsichten' and len(rest) >= 4:
        return entsichten(rest[0], rest[1], rest[2], rest[3] == 'true', rest[4:])
    if befehl == 'fortsetzung' and rest:
        print(fortsetzung(rest[0], rest[1:]))
        return 0
    if befehl == 'fertig' and len(rest) == 2:
        print(fertig(*rest))
        return 0
    if befehl == 'feld' and len(rest) == 2:
        print((laden(rest[0]) or {}).get(rest[1]) or '')
        return 0
    if befehl == 'gescheitert' and len(rest) == 1:
        print(', '.join(x['art'] for x in (laden(rest[0]) or {}).get('laeufe', []) if not x['bloecke']))
        return 0
    if befehl == 'kurz' and len(rest) == 1:
        return kurz(rest[0])
    print('Falscher Aufruf (siehe --help)', file=sys.stderr)
    return 2


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
