import { PrepPlayerComponent } from './prep-player.component';

// b1-rk-breitstufe-zeilen-auseinander: „Letzte Partien" — ab 2400 px Datum und Gegner so schmal wie ihr Inhalt.
describe('UI-Sweep b1 — Spielervorbereitung „Letzte Partien" ab 2400 px', () => {
  it('Datum- und Gegnerspalte nur in der Breitbild-Stufe einzeilig, ohne %-Breiten', () => {
    const css = (((PrepPlayerComponent as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? []).join('\n').replace(/\s/g, '');
    const at = css.indexOf('@media(min-width:2400px)');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at)).toMatch(/table\.recenttd:nth-child\(1\),[^{]*table\.recenttd:nth-child\(2\)\{white-space:nowrap/);
    expect(css).not.toContain('width:1%');
  });

  it('Nachprüfung: Tabelle ab 2400 px nur so breit wie ihr Inhalt — Ergebnis direkt hinter der Zugfolge', () => {
    const css = (((PrepPlayerComponent as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? []).join('\n').replace(/\s/g, '');
    const at = css.indexOf('@media(min-width:2400px)');
    expect(css.slice(at)).toMatch(/\.card\.inline(\[[^\]]*\])?table\.recent(\[[^\]]*\])?\{width:auto;max-width:100%/);
    expect(css.slice(0, at)).not.toContain('width:auto');
  });
});

// prep-card.scss ist ein eigenes, nachgeladenes Bündel: hier der Quelltext.
describe('Spielervorbereitung: Kartenstile der Seite (d16)', () => {
  let css = '';
  beforeAll(async () => { css = (await (await fetch('/base/src/app/features/prep/prep-card.scss')).text()).replace(/\s+/g, ' '); });

  // d16-l-feldrahmen-kontrast: die html-Regel von LeagueHub trifft hier nicht — eine dort neue Farbvariable fehlte sonst still
  it('jede Farbvariable von LeagueHub ist gesetzt, ein Textfeld hat einen Rahmen', async () => {
    const own = /\.prep-card-scope \{(.*?)@include/.exec(css)![1];
    const lh = (await (await fetch('/base/src-leaguehub/leaguehub.scss')).text()).replace(/\/\*[\s\S]*?\*\//g, '');
    const names = (s: string) => Array.from(s.matchAll(/(--[a-z-]+)\s*:/g)).map(m => m[1]);
    const dark = names(/html\.dark-theme \{([\s\S]*?)\}/.exec(lh)![1]).filter(n => n !== '--on-red');   // rote Flächen hat die Karte nicht
    expect(dark).toContain('--field-line');
    for (const n of dark) expect(names(own)).withContext(n).toContain(n);

    const style = document.createElement('style');
    style.textContent = `.pc-probe {${own}} .pc-probe input { border: 1px solid var(--field-line); }`;
    const host = document.createElement('div');
    host.className = 'pc-probe';
    host.innerHTML = '<input><i style="color: var(--mat-sys-outline, #7d8998)"></i>';
    document.body.append(style, host);
    try {
      const field = getComputedStyle(host.querySelector('input')!);
      expect(field.borderTopStyle).toBe('solid');
      expect(field.borderTopColor).toBe(getComputedStyle(host.querySelector('i')!).color);
    } finally { style.remove(); host.remove(); }
  });

  it('Eröffnungsbaum: das Brett wächst ab 600 px mit der Seite', () => {
    expect(css).toMatch(/@media \(min-width: 600px\) \{ \.prep-card-scope \.card\.inline \.tree-body \{ grid-template-columns: minmax\(0, clamp\(240px, 32vw, 400px\)\) minmax\(0, 1fr\)/);
  });

  it('„Letzte Partien“: die Datumsspalte nimmt zwischen 900 und 2400 px nicht die übrige Breite', () => {
    expect(css).toMatch(/@media \(min-width: 900px\) and \(max-width: 2399\.98px\) \{ \.prep-card-scope \.card\.inline table\.recent td:first-child \{ width: 1%/);
  });
});
