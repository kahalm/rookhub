#!/usr/bin/env python3
"""Video-Archiv: schon auf dem Server gesicherte Kursvideos einem RookHub-Konto zuordnen (docs/api/video-archiv.md).

Liest die index.json der Server-Sicherung (chessly_videos.py / chessable_videos.py) und lädt jede fertige mp4 samt VTT über
das Upload-Protokoll der Erweiterung hoch (/api/extension/videos/...). Das Video gehört danach dem Konto des API-Tokens.

Seit RookHub 1.182.0 (eine Datei je Video): Zugriffsnachweis = SHA-256 des ersten Teils der Vimeo-Video-Spur (gleiche Wahl wie
RepCheck: Config mit Referer, default_cdn avc_url, höchste Variante <= 1080p, #EXT-X-MAP bzw. erstes Segment). Liegt das Video
schon in RookHub (lookup), wird es damit per claim übernommen; sonst geht der Hash als fester Nachweis mit dem Upload mit
(zählt nur bei Admin-Token) — so können weitere Konten die importierte Datei sofort bekommen. --no-proof: nichts bei Vimeo holen.

Aufruf:
  python3 -I import.py /srv/media/claude-sessions/chessly-videos --token-file ~/.config/rookhub/dev-extension-token [--dev] [--apply]
  --base URL      RookHub-Adresse (Vorgabe: Dev http://localhost:8087 mit --dev, sonst https://rookhub.org)
  --limit N       höchstens N Videos (zum Ausprobieren)
  --apply         wirklich hochladen (ohne: nur Probelauf — zählt, prüft known)
  --no-proof      keinen Nachweis bei Vimeo holen (Datei dann nicht teilbar, vorhandene nicht per claim übernehmbar)
Prod nur auf ausdrücklichen Zuruf des Users.
"""
import argparse, hashlib, json, os, re, sys, time, urllib.parse, urllib.request, urllib.error

CHUNK = 8 * 1024 * 1024
UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
REFERER = {'chessly': 'https://chessly.com/', 'chessable': 'https://www.chessable.com/'}
MAX_HEIGHT = 1080
_last_vimeo = [0.0]


def vimeo_get(url, referer, rng=None):
    wait = _last_vimeo[0] + 1.5 - time.time()   # gedrosselt wie die Sicherungsskripte
    if wait > 0:
        time.sleep(wait)
    _last_vimeo[0] = time.time()
    r = urllib.request.Request(url, headers={'User-Agent': UA, 'Referer': referer})
    if rng:
        r.add_header('Range', 'bytes=%d-%d' % (rng[0], rng[0] + rng[1] - 1))
    with urllib.request.urlopen(r, timeout=60) as resp:
        return resp.read()


def _attrs(s):
    return dict((m.group(1), m.group(2).strip('"')) for m in re.finditer(r'([A-Z0-9-]+)=("[^"]*"|[^,]*)', s))


def _byterange(s):
    n, _, o = s.partition('@')
    return int(n), (int(o) if o else None)


MIN_TS_PROOF = 64 * 1024   # wie UserVideoTrackFormat.MinTransportStreamProofBytes
MIN_PROOF = 512            # wie UserVideoTrackFormat.MinFixedProofBytes


def covers_header(data):
    """Deckt der erste Teil der Spur den ganzen Dateikopf ab (ftyp + moov bzw. bei MPEG-TS die Mindestlänge)?"""
    if len(data) < MIN_PROOF:
        return False
    if data[0] == 0x47 and data[188:189] == b'\x47' and data[376:377] == b'\x47':
        return len(data) >= MIN_TS_PROOF
    pos, ftyp = 0, False
    while pos + 8 <= len(data):
        size, typ = int.from_bytes(data[pos:pos + 4], 'big'), data[pos + 4:pos + 8]
        if size == 1:
            size = int.from_bytes(data[pos + 8:pos + 16], 'big')
        if size < 8 or pos + size > len(data):
            return False
        pos += size
        if typ == b'ftyp':
            ftyp = True
        elif typ == b'moov':
            return ftyp
    return False


def first_part_proof(source, vimeo_id):
    """(sha256, bytes) des ersten Teils der Video-Spur — genau wie RepCheck (extension/lib/vimeo-hls.js) ihn wählt.
    None, wenn er den Dateikopf nicht ganz abdeckt (der Server nähme ihn nicht an)."""
    ref = REFERER[source]
    cfg = json.loads(vimeo_get('https://player.vimeo.com/video/%s/config' % vimeo_id, ref))
    hls = cfg['request']['files']['hls']
    cdn_name = hls.get('default_cdn') if hls.get('default_cdn') in hls['cdns'] else next(iter(hls['cdns']))
    cdn = hls['cdns'][cdn_name]
    master_url = cdn.get('avc_url') or cdn['url']
    lines = vimeo_get(master_url, ref).decode().replace('\r', '').split('\n')
    variants = []
    for i, ln in enumerate(lines):
        if ln.startswith('#EXT-X-STREAM-INF:'):
            a = _attrs(ln[18:])
            uri = lines[i + 1].strip() if i + 1 < len(lines) else ''
            h = int(a.get('RESOLUTION', '0x0').split('x')[1] or 0)
            if uri:
                variants.append((h, int(a.get('BANDWIDTH', 0) or 0), urllib.parse.urljoin(master_url, uri)))
    ok = [v for v in variants if v[0] and v[0] <= MAX_HEIGHT]
    best = sorted(ok, key=lambda v: (-v[0], -v[1]))[0] if ok else sorted(variants, key=lambda v: (v[0], v[1]))[0]
    media_url = best[2]
    media = vimeo_get(media_url, ref).decode().replace('\r', '').split('\n')
    rng = None
    for ln in media:
        ln = ln.strip()
        if ln.startswith('#EXT-X-MAP:'):
            a = _attrs(ln[11:])
            url = urllib.parse.urljoin(media_url, a['URI'])
            if a.get('BYTERANGE'):
                n, o = _byterange(a['BYTERANGE'])
                rng = (o or 0, n)
            break
        if ln.startswith('#EXT-X-BYTERANGE:'):
            n, o = _byterange(ln[17:])
            rng = (o or 0, n)
        elif ln and not ln.startswith('#'):
            url = urllib.parse.urljoin(media_url, ln)
            break
    else:
        raise RuntimeError('leere Playlist')
    data = vimeo_get(url, ref, rng)
    if rng and len(data) > rng[1]:
        data = data[:rng[1]]
    if not covers_header(data):
        return None
    return hashlib.sha256(data).hexdigest(), len(data)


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


def upload(base, token, folder, it, with_proof=True):
    m = meta(it)
    proof = None
    if with_proof:
        try:
            proof = first_part_proof(m['source'], m['vimeoId'])
        except Exception as e:  # noqa
            print('  Nachweis nicht holbar (%s) - ohne' % str(e)[:120], flush=True)
    _, lk = req(base, token, 'GET', '/api/extension/videos/lookup?source=%s&vimeoId=%s' % (m['source'], m['vimeoId']))
    if lk.get('mine'):
        return 'schon da'
    if lk.get('available') and proof:
        dur = m.get('durationSec') or lk.get('durationSec')
        body = dict(m, proof={'firstSegmentSha256': proof[0], 'firstSegmentBytes': proof[1], 'durationSec': dur})
        st, r = req(base, token, 'POST', '/api/extension/videos/claim', body, expect=(200, 403))
        if st == 200:
            return 'übernommen (claim)'
    if proof:
        m['firstSegmentSha256'], m['firstSegmentBytes'] = proof
    st, s = req(base, token, 'POST', '/api/extension/videos/uploads', m)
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
    ap.add_argument('--no-proof', action='store_true')
    a = ap.parse_args()
    base = a.base or ('http://localhost:8087' if a.dev else 'https://rookhub.org')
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
            res = upload(base, token, a.folder, it, not a.no_proof)
        except Exception as e:  # noqa
            res = 'FEHLER ' + str(e)[:300]
        print('%d/%d %s %s: %s (%.0fs)' % (k + 1, len(todo), source_of(it), it.get('relBase'), res, time.time() - t0), flush=True)


if __name__ == '__main__':
    main()
