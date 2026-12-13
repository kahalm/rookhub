/**
 * `color: color-mix(… currentColor …)` ist in Chrome/WebView 111–118 UNSICHTBAR (currentColor wird dort in `color` als
 * durchsichtig gerechnet; background/border/fill/outline/… sind in Ordnung) — am Boox Tab X C fehlten Kapitelköpfe,
 * Untertitel und Hinweise (2026-12-13). Abgeschwächte Schrift rechnet deshalb aus `--rh-ink` (`src/_tokens.scss`).
 *
 * Die Quelltexte aller Oberflächen liefert karma.conf.js aus (ts, html, scss; included: false).
 */
export {};

type Served = { __karma__?: { files?: Record<string, unknown> } };

const BAD = [
  /(?<![\w-])color\s*:\s*[^;{}]*color-mix\([^;{}]*currentcolor/i,
  // Variablen, die als Schriftfarbe eingesetzt werden (--sw-muted …)
  /--[\w-]*(?:muted|ink|text)[\w-]*\s*:\s*[^;{}]*color-mix\([^;{}]*currentcolor/i,
];

/** Treffer (gekürzt) in einem Quelltext, Kommentare ausgenommen. */
function paleCurrentColor(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1').replace(/<!--[\s\S]*?-->/g, '');
  return BAD.map(re => re.exec(code)?.[0].slice(0, 90)).filter((m): m is string => !!m);
}

describe('--rh-ink statt currentColor in gemischter Schriftfarbe (Chrome 111)', () => {
  it('erkennt das Muster auch verschachtelt und über mehrere Zeilen — andere Eigenschaften und Kommentare nicht', () => {
    expect(paleCurrentColor('.a { color: color-mix(in srgb, currentColor 60%, transparent); }').length).toBe(1);
    expect(paleCurrentColor('.a { color: var(--x, color-mix(in srgb,\n currentColor 60%, transparent)); }').length).toBe(1);
    expect(paleCurrentColor('.a { color: color-mix(in srgb, var(--rh-error) 80%, currentColor); }').length).toBe(1);
    expect(paleCurrentColor('.a { --sw-muted: color-mix(in srgb, currentColor 62%, transparent); }').length).toBe(1);
    expect(paleCurrentColor('.a { color: red; background-color: color-mix(in srgb, currentColor 8%, transparent); }')).toEqual([]);
    expect(paleCurrentColor('.a { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); fill: currentColor; }')).toEqual([]);
    expect(paleCurrentColor('/* color: color-mix(in srgb, currentColor 60%, transparent) */')).toEqual([]);
  });

  it('kein Stil einer Oberfläche mischt currentColor in die Schriftfarbe', async () => {
    const urls = Object.keys((globalThis as Served).__karma__?.files ?? {})
      .filter(u => /^\/base\/src[\w-]*\/.+\.(ts|html|scss)$/.test(u) && !u.endsWith('.spec.ts') && !u.endsWith('/changelog-data.ts'));
    expect(urls.filter(u => u.endsWith('.scss')).length).withContext('karma.conf.js liefert die Stile nicht aus').toBeGreaterThan(30);
    const offenders: string[] = [];
    for (let i = 0; i < urls.length; i += 50) {
      await Promise.all(urls.slice(i, i + 50).map(async url => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        for (const hit of paleCurrentColor(await res.text())) offenders.push(`${url.replace('/base/', '')}: ${hit}`);
      }));
    }
    expect(offenders).withContext('Chrome 111 zeigt diese Schrift nicht — var(--rh-ink) statt currentColor (src/_tokens.scss)').toEqual([]);
  }, 30000);

  it('--rh-ink ist in heutigen Browsern genau currentColor: geerbte Schriftfarbe, nicht die der Seite', () => {
    const host = document.createElement('div');
    host.style.color = 'rgb(200, 40, 40)';
    host.innerHTML = '<i style="color: color-mix(in srgb, var(--rh-ink) 60%, transparent)">x</i>'
      + '<b style="color: color-mix(in srgb, currentColor 60%, transparent)">x</b>';
    document.body.appendChild(host);
    const [ink, current] = Array.from(host.children, e => getComputedStyle(e).color);
    host.remove();
    expect(ink).toBe(current);
    expect(ink).toContain('0.784');
  });
});
