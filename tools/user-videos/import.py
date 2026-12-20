#!/usr/bin/env python3
"""Video-Archiv: schon auf dem Server gesicherte Kursvideos einem RookHub-Konto zuordnen (docs/api/video-archiv.md).

Liest die index.json der Server-Sicherung (chessly_videos.py / chessable_videos.py) und lädt jede fertige mp4 samt VTT über
das Upload-Protokoll der Erweiterung hoch (/api/extension/videos/...). Das Video gehört danach dem Konto des API-Tokens.

Aufruf:
  python3 -I import.py /srv/media/claude-sessions/chessly-videos --token-file ~/.config/rookhub/dev-extension-token [--dev] [--apply]
  --base URL      RookHub-Adresse (Vorgabe: Dev http://localhost:8087 mit --dev, sonst https://rookhub.oberschmid.homes)
  --limit N       höchstens N Videos (zum Ausprobieren)
  --apply         wirklich hochladen (ohne: nur Probelauf — zählt, prüft known)
Prod nur auf ausdrücklichen Zuruf des Users.
"""
import argparse, json, os, sys, time, urllib.request, urllib.error

CHUNK = 8 * 1024 * 1024


def req(base, token, method, path, body=None, ctype='application/json', expect=(200,)):
    data = None
    if body is not None:
        data = json.dumps(body).encode() if ctype == 'application/json' else body
    r = urllib.request.Request(base.rstrip('/') + path, data=data, method=method)
    r.add_header('Authorization', 'Bearer ' + token)
    r.add_header('User-Agent', 'rookhub-video-import/1')
    if data is not None:
        r.add_header('Content-Type', ctype)
    for attempt in range(6):
        try:
            with urllib.request.urlopen(r, timeout=300) as resp:
                raw = resp.read()
                return resp.status, (json.loads(raw) if raw else None)
        except urllib.error.HTTPError as e:
            raw = e.read()
            if e.code == 429:
                time.sleep(int(e.headers.get('Retry-After') or 10))
                continue
            if e.code in expect:
                return e.code, (json.loads(raw) if raw else None)
            raise RuntimeError('%s %s -> %d %s' % (method, path, e.code, raw[:300].decode('utf-8', 'replace')))
        except urllib.error.URLError:
            time.sleep(5 * (attempt + 1))
    raise RuntimeError('%s %s: keine Antwort' % (method, path))


def source_of(it):
    return 'chessable' if it.get('src') == 'chessable' else 'chessly'


def meta(it):
    return {
        'source': source_of(it), 'vimeoId': str(it['vimeoId']), 'title': it.get('title'),
        'courseId': str(it.get('courseId') or '') or None, 'courseTitle': it.get('course'),
        'chapterId': str(it.get('chapterId') or '') or None, 'chapterTitle': it.get('chapter'), 'chapterNo': it.get('chapterNo'),
        'lessonId': str(it.get('lessonId') or '') or None, 'lessonTitle': it.get('title'), 'lessonNo': it.get('lessonNo'),
        'durationSec': it.get('durationSec') or (it.get('vimeo') or {}).get('duration'),
        'height': (it.get('video') or {}).get('height'), 'tracks': ['video'],
        'markers': it.get('markers') or None,
    }


def upload(base, token, folder, it):
    st, s = req(base, token, 'POST', '/api/extension/videos/uploads', meta(it))
    if s.get('alreadyExists'):
        return 'schon da'
    uid = s['uploadId']
    if s['state'] == 'uploading':
        path = os.path.join(folder, it['video']['file'])
        size = os.path.getsize(path)
        off = s['received'].get('video', 0)
        with open(path, 'rb') as f:
            f.seek(off)
            while off < size:
                chunk = f.read(CHUNK)
                st, r = req(base, token, 'PUT', '/api/extension/videos/uploads/%s/tracks/video?offset=%d' % (uid, off), chunk,
                            'application/octet-stream', expect=(200, 409))
                if st == 409:
                    off = r['received']; f.seek(off); continue
                off = r['received']
        for t in (it.get('subs') or {}).get('tracks') or []:
            p = os.path.join(folder, t['file'])
            if os.path.exists(p) and t.get('lang'):
                with open(p, 'rb') as f:
                    req(base, token, 'PUT', '/api/extension/videos/uploads/%s/subtitles?lang=%s' % (uid, t['lang']), f.read(),
                        'text/vtt', expect=(204,))
        req(base, token, 'POST', '/api/extension/videos/uploads/%s/complete' % uid, None, expect=(202,))
    for _ in range(360):
        st, s = req(base, token, 'GET', '/api/extension/videos/uploads/%s' % uid)
        if s['state'] in ('done', 'failed'):
            break
        time.sleep(2)
    return s['state'] + ((' ' + s['error']) if s.get('error') else '')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('folder')
    ap.add_argument('--token-file', required=True)
    ap.add_argument('--dev', action='store_true')
    ap.add_argument('--base')
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--apply', action='store_true')
    a = ap.parse_args()
    base = a.base or ('http://localhost:8087' if a.dev else 'https://rookhub.oberschmid.homes')
    token = open(os.path.expanduser(a.token_file), encoding='utf-8').read().strip()
    idx = json.load(open(os.path.join(a.folder, 'index.json'), encoding='utf-8'))
    items = [it for it in idx['items'] if (it.get('video') or {}).get('status') == 'ok' and it.get('vimeoId')]
    seen, uniq = set(), []
    for it in items:   # gleiche vimeoId in mehreren Lektionen (Hardlinks) nur einmal
        k = (source_of(it), str(it['vimeoId']))
        if k not in seen:
            seen.add(k); uniq.append(it)
    known = set()
    by_src = {}
    for it in uniq:
        by_src.setdefault(source_of(it), []).append(str(it['vimeoId']))
    for src, ids in by_src.items():
        for i in range(0, len(ids), 500):
            _, r = req(base, token, 'POST', '/api/extension/videos/known', {'source': src, 'vimeoIds': ids[i:i + 500]})
            known |= {(src, v) for v in r['known']}
    todo = [it for it in uniq if (source_of(it), str(it['vimeoId'])) not in known]
    if a.limit:
        todo = todo[:a.limit]
    gb = sum(it['video'].get('bytes', 0) for it in todo) / 1e9
    print('%s: %d fertige Videos, %d eindeutig, %d schon in RookHub, %d zu laden (%.1f GB) -> %s'
          % (a.folder, len(items), len(uniq), len(known), len(todo), gb, base))
    if not a.apply:
        print('Probelauf (ohne --apply).')
        return
    for k, it in enumerate(todo):
        t0 = time.time()
        try:
            res = upload(base, token, a.folder, it)
        except Exception as e:  # noqa
            res = 'FEHLER ' + str(e)[:300]
        print('%d/%d %s %s: %s (%.0fs)' % (k + 1, len(todo), source_of(it), it.get('relBase'), res, time.time() - t0), flush=True)


if __name__ == '__main__':
    main()
