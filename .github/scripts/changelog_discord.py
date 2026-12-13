#!/usr/bin/env python3
"""Postet neue Changelog-Einträge aus changelog.ts in den Discord-Changelog-Channel.

Läuft im GitHub-Actions-Workflow ``changelog-discord.yml`` nach jedem Push auf
master, der changelog.ts ändert. Vergleicht den Stand vor dem Push (``BEFORE``) mit dem ausgecheckten und findet
die NEU hinzugekommenen Versions-Einträge und postet jeden einzeln (älteste
zuerst, englischer Text) als „silent message" (keine Push-Benachrichtigung).

RookHubs changelog.ts ist die Single Source of Truth für den ganzen Stack —
Crawler-/piratechess-/log-watcher-/RepCheck-Änderungen stehen ebenfalls hier.

Bewusst nur Stdlib. Fehlt das Secret ``DISCORD_CHANGELOG_WEBHOOK``, beendet
sich das Script mit Exit 0 (Workflow bleibt grün, bis das Secret gesetzt ist).

ENV: WEBHOOK, BEFORE, REPO_LABEL (Default "RookHub"), SINCE_VERSION
(optional; per workflow_dispatch — postet alle Einträge von dieser Version bis
zum neuesten, chronologisch — zum Nachreichen nach einem Ausfall).
"""

import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

# ACHTUNG: die EINTRÄGE stehen seit dem Changelog-Split (v0.355.0) in changelog-data.ts;
# changelog.ts trägt nur noch APP_VERSION + Typen. Zeigte dieser Pfad auf die alte Datei,
# fand `parse_entries` nichts, `main()` stieg mit Exit 0 aus — und der Workflow blieb grün,
# während rund 32 Versionen unangekündigt liefen. Deshalb unten auch Exit 1 bei „keine Einträge".
CHANGELOG = 'src/frontend/app/src/environments/changelog-data.ts'
# Beide Anführungszeichen und beliebige Umbrüche: seit 1.150.1 stehen Einträge auch als `{⏎ version: '…'` in der Datei.
# Der alte Ausdruck (nur "…", alles in einer Diff-Zeile) fand sie nicht, und der Lauf blieb grün.
_ENTRY_RE = re.compile(
    r'\{\s*version:\s*(["\'])(?P<version>[^"\']+)\1,\s*date:\s*(["\'])(?P<date>[^"\']+)\3')
_EN_RE = re.compile(r'\ben:\s*(?P<q>["\'`])(?P<en>(?:(?!(?P=q))[^\\]|\\.)*)(?P=q)', re.S)
# Zum Gegenzählen: jede `version:`-Zeile muss einen Eintrag ergeben, sonst ist das Format wieder gewandert.
_VERSION_LINE_RE = re.compile(r'^\s*(?:\{\s*)?version:\s*\S', re.M)
_DISCORD_LIMIT = 2000
_TRUNCATE_AT = 1900
# SUPPRESS_NOTIFICATIONS ("silent message"): kein Push/Desktop-Ping.
_SILENT_FLAG = 4096


def parse_entries(text: str) -> dict[str, tuple[str, list[str]]]:
    """changelog.ts → {version: (date, [en-Texte])}, Reihenfolge wie in der Datei."""
    entries: dict[str, tuple[str, list[str]]] = {}
    matches = list(_ENTRY_RE.finditer(text))
    for i, m in enumerate(matches):
        start = m.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        block = text[start:end]
        en_texts = [re.sub(r'\\(["\'`\\])', r'\1', d.group('en')) for d in _EN_RE.finditer(block)]
        entries[m.group('version')] = (m.group('date'), en_texts)
    return entries


def added_versions(before_text: str, after_text: str) -> list[str]:
    """Versionen, die es im alten Stand noch nicht gab, älteste zuerst (Datei ist neueste-zuerst).

    Vergleicht die beiden Dateistände statt der Diff-Zeilen — unabhängig davon, wie ein Eintrag umbrochen ist."""
    old = parse_entries(before_text)
    return [v for v in reversed(list(parse_entries(after_text))) if v not in old]


def build_message(label: str, version: str, date: str, en_texts: list[str]) -> str:
    body = '\n'.join(f'• {t}' for t in en_texts) or '(kein Text)'
    msg = f'**{label} v{version}** ({date})\n{body}'
    if len(msg) > _DISCORD_LIMIT:
        msg = msg[:_TRUNCATE_AT].rstrip() + ' …'
    return msg


def _post(webhook: str, content: str, tries: int = 6) -> None:
    """POST an den Discord-Webhook. Rate-Limit (HTTP 429) wird per Retry-After
    abgewartet und wiederholt — wichtig fuer grosse Backfills (Discord erlaubt
    nur ~30 Webhook-Nachrichten/min). Andere HTTP-Fehler (z. B. 404 = toter
    Webhook) schlagen bewusst laut fehl."""
    data = json.dumps({'content': content, 'flags': _SILENT_FLAG}).encode('utf-8')
    headers = {'Content-Type': 'application/json',
               # Expliziter User-Agent: Discords Cloudflare blockt Pythons
               # urllib-Default-UA mit 403 (error code 1010).
               'User-Agent': 'rookhub-changelog-webhook/1.0'}
    for attempt in range(tries):
        req = urllib.request.Request(webhook, data=data, headers=headers, method='POST')
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                resp.read()
            return
        except urllib.error.HTTPError as e:
            if e.code != 429 or attempt == tries - 1:
                raise
            wait = 2.0
            try:  # Discord liefert retry_after (Sekunden) meist im JSON-Body
                body = json.loads(e.read().decode('utf-8') or '{}')
                wait = float(body.get('retry_after', 0)) or wait
            except Exception:
                pass
            ra = e.headers.get('Retry-After')
            if ra:
                try:
                    wait = max(wait, float(ra))
                except ValueError:
                    pass
            print(f'429 rate-limited — warte {wait:.1f}s (Versuch {attempt + 1}/{tries})')
            time.sleep(min(wait + 0.5, 30))


def main() -> int:
    webhook = os.environ.get('WEBHOOK', '').strip()
    if not webhook:
        print('DISCORD_CHANGELOG_WEBHOOK nicht gesetzt — überspringe Announce.')
        return 0

    label = os.environ.get('REPO_LABEL', 'RookHub')
    before = os.environ.get('BEFORE', '')

    with open(CHANGELOG, encoding='utf-8') as f:
        text = f.read()
    entries = parse_entries(text)
    if not entries:
        # Kein leerer Changelog, sondern ein kaputter Pfad/Parser: laut scheitern, statt grün zu
        # bleiben (genau daran blieb der Ausfall nach dem Changelog-Split ein halbes Jahr unbemerkt).
        print(f'FEHLER: keine Changelog-Einträge in {CHANGELOG} gefunden — Pfad/Format geändert?',
              file=sys.stderr)
        return 1
    expected, found = len(_VERSION_LINE_RE.findall(text)), len(_ENTRY_RE.findall(text))  # nicht len(entries): doppelte Versionen
    if expected != found or not all(texts for _, texts in entries.values()):
        bad = [v for v, (_, texts) in entries.items() if not texts]
        print(f'FEHLER: {expected} version-Zeilen, aber {found} Einträge gelesen; ohne en-Text: {bad[:5]} '
              '— Format geändert?', file=sys.stderr)
        return 1

    # Backfill (workflow_dispatch mit since_version): alle Eintraege von dieser
    # Version bis zum neuesten nachreichen — z. B. nach einem defekten Webhook.
    since = os.environ.get('SINCE_VERSION', '').strip()
    versions: list[str] = []
    if since:
        if since not in entries:
            print(f'since_version {since!r} nicht in changelog.ts gefunden — nichts zu posten.')
            return 0
        all_versions = list(entries)  # neueste zuerst (Dateireihenfolge)
        idx = all_versions.index(since)
        versions = list(reversed(all_versions[:idx + 1]))  # since..neueste, chronologisch
        print(f'Backfill: poste {len(versions)} Eintraege von v{since} bis v{all_versions[0]}.')
    # „Poste den neuesten Eintrag" ist das Netz für den Fall, dass wir gar keinen Diff auswerten
    # KONNTEN (erster Push eines Branches mit Null-SHA, `before` fehlt, git-Fehler). Ein Diff, der
    # sauber lief und keine NEUE Versionszeile enthält, heißt dagegen „nichts zu posten": sonst
    # postet jede Nachbesserung an einem bestehenden Eintrag (typografische Anführungszeichen!)
    # und jeder reine Versions-Bump die aktuellste Version ein zweites Mal in den Channel.
    diff_evaluated = False
    have_before = bool(before) and not set(before) <= {'0'}
    if have_before and not since:
        try:
            old_text = subprocess.run(
                ['git', 'show', f'{before}:{CHANGELOG}'],
                capture_output=True, text=True, encoding='utf-8', check=True).stdout
            versions = added_versions(old_text, text)
            diff_evaluated = True
        except subprocess.CalledProcessError as e:
            print(f'git show fehlgeschlagen ({e}) — Fallback auf neuesten Eintrag.')
    if not versions:
        if diff_evaluated:
            print('Kein NEUER Changelog-Eintrag im Diff — nichts zu posten.')
            return 0
        versions = [next(iter(entries))]  # neuester Eintrag (Datei ist neueste-zuerst)

    for v in versions:
        date, en_texts = entries[v]
        _post(webhook, build_message(label, v, date, en_texts))
        print(f'Gepostet: {label} v{v}')
        time.sleep(1)
    return 0


if __name__ == '__main__':
    sys.exit(main())
