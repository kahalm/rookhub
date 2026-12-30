import { SharedGameComponent } from './shared-game.component';
import { GameRecapComponent } from './game-recap.component';

/** Stilregeln als Text (Karma läuft 1 400 px breit — Media-Query-Regeln lassen sich nur so prüfen). */
function cssOf(cmp: unknown): string {
  return ((cmp as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ')
    .replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\[_nghost-%COMP%\]/g, '').replace(/--%NS%/g, '--');
}

function blockOf(css: string, query: string): string {
  const start = css.indexOf(query);
  if (start < 0) return '';
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  return '';
}

/** Regeln außerhalb aller @media-Blöcke. */
function baseOf(css: string): string {
  let out = css;
  for (let i = out.indexOf('@media'); i >= 0; i = out.indexOf('@media')) out = out.replace(blockOf(out, out.slice(i, out.indexOf('{', i))), '');
  return out;
}

describe('SharedGameComponent Layout (UI-Sweep a1)', () => {
  const css = cssOf(SharedGameComponent);
  const base = baseOf(css);

  it('die Live-Leiste schrumpft in der scrollenden Spalte nicht unter ihren Inhalt', () => {
    const style = document.createElement('style');
    style.textContent = base;
    const host = document.createElement('div');
    host.innerHTML = `<div class="side-section" style="max-height:200px;overflow-y:auto">
      <div class="live-slot" style="min-height:0"><div style="height:150px"></div></div>
      <div class="review-slot"><div style="height:300px"></div></div></div>`;
    document.body.append(style, host);
    const box = (c: string) => host.querySelector('.' + c)!.getBoundingClientRect();
    expect(box('live-slot').height).toBe(150);
    expect(box('review-slot').top).toBeGreaterThanOrEqual(box('live-slot').bottom);
    host.remove(); style.remove();
  });

  it('a1-rk-shared-kopf-grund: Knopf + Grund in einer schmalen Hülle, der Grund ist keine 100-%-Zeile mehr', () => {
    expect(base).toMatch(/\.analyze-wrap \{ ?display: flex; flex-direction: column; align-items: flex-end;[^}]*max-width: 280px/);
    expect(base).not.toMatch(/\.analyze-no-engine \{[^}]*flex: 1 1 100%/);
    const mobile = blockOf(css, '@media (max-width: 768px)');
    expect(mobile).toContain('.header-actions > .analyze-wrap');
    // Nur das ⋮: die Hülle zählt als Knopf (sonst rückte die Zeile fälschlich hoch).
    expect(mobile).toContain(':has(> .analyze-wrap,');
  });

  it('a1-rk-partie-kopf-tablet: 769–1279 px Knöpfe in eigener Zeile, Abzeichen brechen nicht in sich', () => {
    const tablet = blockOf(css, '@media (min-width: 769px) and (max-width: 1279.98px)');
    expect(tablet).withContext('Tablet-Media-Query fehlt').not.toBe('');
    expect(tablet).toMatch(/\.header \{ ?grid-template-columns: auto minmax\(0, ?1fr\);/);
    expect(tablet).toMatch(/\.header-actions \{ ?grid-column: 1 \/ -1; justify-content: flex-start/);
    expect(base).toMatch(/\.meta > span \{ ?white-space: nowrap;/);
  });

  it('d12-rk-analyse-kopfzeile-menue-allein-in-zeile: am Tablet steht das ⋮ fest oben rechts neben dem Titel', async () => {
    const tablet = blockOf(css, '@media (min-width: 769px) and (max-width: 1279.98px)');
    expect(tablet).toMatch(/\.header \{ ?position: relative; padding-right: 52px; ?\}/);
    expect(tablet).toMatch(/\.header \.game-menu \{ ?position: absolute; top: 0; right: 0; ?\}/);
    const inner = tablet.slice(tablet.indexOf('{') + 1, -1);
    const style = document.createElement('style');
    style.textContent = base + inner;
    const host = document.createElement('div');
    host.style.width = '820px';
    host.innerHTML = `<div class="header"><div class="title"><h1 style="margin:0;font-size:20px">A – B</h1></div>
      <div class="header-actions" style="display:flex;flex-wrap:wrap;gap:8px">
        <button style="width:160px">Ohne Engine</button><span style="white-space:nowrap;width:330px;display:inline-block">Zusammenfassung angefordert … 48:45</span>
        <button style="width:240px">Eigene Fehler nachspielen (1)</button><button class="game-menu" style="width:40px;height:40px">⋮</button></div></div>`;
    document.head.appendChild(style);
    document.body.appendChild(host);
    try {
      const title = (host.querySelector('h1') as HTMLElement).getBoundingClientRect();
      const menu = (host.querySelector('.game-menu') as HTMLElement).getBoundingClientRect();
      expect(Math.abs(menu.top - title.top)).toBeLessThan(16);
    } finally { host.remove(); style.remove(); }
  });

  it('a1-rk-elo-verwaist: Name und Elo als Einheit, „(Elo n)" ohne Umbruch', () => {
    expect(base).toMatch(/\.players \.pl \{ ?display: inline-block; max-width: 100%/);
    expect(base).toMatch(/\.players \.elo \{[^}]*white-space: nowrap/);
  });

  it('a1-rk-partie-tablet-brett: Brett rechnet mit 400 px Abzug, Brettleiste nie breiter als das Brett', () => {
    expect(base).toContain('calc(100vw - 400px)');
    expect(base).not.toContain('100vw - 440px');
    expect(base).toMatch(/\.board-section \{[^}]*min-width: 0/);
    expect(base).toMatch(/\.nav \{[^}]*max-width: 100%; box-sizing: border-box/);
    expect(base).toMatch(/\.nav \.nav-prev, \.nav \.nav-next \{ ?flex: 0 1 64px; width: 64px; min-width: 44px/);
    expect(base).toContain('margin-right: clamp(6px, calc(var(--board-size) / 10 - 30px), 20px)');
  });

  it('a1-rk-brettleiste-plus: am Handy Nebenknöpfe 36 px, Sprung-Abstände 6 px', () => {
    const phone = blockOf(css, '@media (max-width: 480px)');
    expect(phone).toMatch(/\.nav \.mat-mdc-icon-button:not\(\.nav-prev\):not\(\.nav-next\) \{ ?width: 36px; height: 36px/);
    const mobile = blockOf(css, '@media (max-width: 768px)');
    expect(mobile).toContain('.nav .nav-start { margin-right: 6px; }');
    expect(mobile).toContain('.nav .nav-end { margin-left: 6px; }');
  });

  it('a1-rk-ultrawide-seitenspalten: ab 2400 px zweite Rasterzeile flexibel (Meisterpartien direkt unter Repertoires)', () => {
    const wide = blockOf(css, '@media (min-width: 2400px)');
    expect(wide).toContain('grid-template-rows: min-content 1fr');
    expect(wide).not.toContain('grid-auto-rows: min-content');
    expect(baseOf(css.replace(wide, ''))).not.toContain('grid-template-rows: min-content 1fr');
  });

  it('d5-rk-game-disabled-reason-narrow-wrap: am Tablet löst sich die Hülle, der Grund steht als eigene Zeile unter der Knopfreihe', () => {
    const tablet = blockOf(css, '@media (min-width: 769px) and (max-width: 1279.98px)');
    expect(tablet).toContain('.analyze-wrap { display: contents; }');
    expect(tablet).toMatch(/\.analyze-no-engine \{ ?order: 99; flex: 1 1 100%; width: auto; min-width: 0; max-width: 60ch;/);
    expect(tablet).toContain('.header-actions:has(.analyze-no-engine) { align-items: center; }');
    expect(tablet).not.toContain('width: max-content');
    // Außerhalb des Tablets bleibt die schmale Hülle (Laptop/PC rechts, Handy volle Breite).
    expect(base).toMatch(/\.analyze-wrap \{ ?display: flex;/);
  });

  it('d5-rk-game-disabled-reason-narrow-wrap: bei 820 px bricht der Grund höchstens zweizeilig um', async () => {
    const tablet = blockOf(css, '@media (min-width: 769px) and (max-width: 1279.98px)');
    const inner = tablet.slice(tablet.indexOf('{') + 1, -1);
    const style = document.createElement('style');
    style.textContent = base + inner;
    const host = document.createElement('div');
    host.style.width = '820px';
    host.innerHTML = `<div class="header-actions" style="font-size:14px">
        <div class="analyze-wrap"><button class="analyze" style="width:180px">Partie analysieren</button>
          <p class="analyze-no-engine">Gerade steht keine Engine bereit — versuch es später noch einmal.</p></div>
        <button class="share" style="width:180px">Teilen-Link kopieren</button><button class="game-menu" style="width:40px">⋮</button></div>`;
    document.head.appendChild(style);
    document.body.appendChild(host);
    const reason = host.querySelector('.analyze-no-engine') as HTMLElement;
    const lh = parseFloat(getComputedStyle(reason).lineHeight) || 12 * 1.4;
    expect(reason.offsetHeight).toBeLessThanOrEqual(2 * lh + 1);
    const btn = (host.querySelector('.analyze') as HTMLElement).getBoundingClientRect();
    const menu = (host.querySelector('.game-menu') as HTMLElement).getBoundingClientRect();
    expect(reason.getBoundingClientRect().top).toBeGreaterThanOrEqual(btn.bottom - 4);
    expect(Math.abs(menu.top - btn.top)).toBeLessThanOrEqual(2);
    host.remove(); style.remove();
  });

  it('d14-rk-partiekopf-knopfluecke: ohne Grund ist die Hülle so breit wie der Knopf, mit Grund mindestens 220 px', () => {
    const style = document.createElement('style');
    style.textContent = base;
    const host = document.createElement('div');
    host.style.width = '900px';
    const row = (reason: string) => `<div class="header-actions"><button style="width:150px">Vorher</button>
        <div class="analyze-wrap"><button class="analyze" style="width:180px">Partie analysieren</button>${reason}</div></div>`;
    host.innerHTML = row('') + row('<p class="analyze-no-engine">Gerade steht keine Engine bereit.</p>');
    document.head.appendChild(style);
    document.body.appendChild(host);
    try {
      const [plain, withReason] = Array.from(host.querySelectorAll('.analyze-wrap')).map(e => e.getBoundingClientRect().width);
      expect(plain).toBeCloseTo(180, 0);
      expect(withReason).toBeGreaterThanOrEqual(220);
      const before = host.querySelector('button')!.getBoundingClientRect(), btn = host.querySelector('.analyze')!.getBoundingClientRect();
      expect(btn.left - before.right).toBeCloseTo(8, 0);
    } finally { host.remove(); style.remove(); }
  });

  it('d5-rk-mobile-karte-randabstand: am Handy behält die Sperr-/Fehlerkarte 16 px Polster, die Partieansicht bleibt randlos', () => {
    const mobile = blockOf(css, '@media (max-width: 768px)');
    expect(mobile).toContain('.shared-page { padding: 0; }');
    expect(mobile).toMatch(/\.shared-page:has\(> ?app-share-unavailable, ?> ?\.load-card\) \{ ?max-width: none; padding: 16px; ?\}/);
    // Nach der randlosen Regel, damit sie gewinnt.
    expect(mobile.indexOf('.shared-page:has(')).toBeGreaterThan(mobile.indexOf('.shared-page { padding: 0; }'));
  });

  it('d10-rk-partiekopf-namen-laptop-gequetscht: Titelspalte mindestens 280 px, Namen brechen nicht mitten im Wort', () => {
    expect(base).toMatch(/\.header \{[^}]*grid-template-columns: auto minmax\(min\(100%, ?280px\), ?1fr\) auto;/);
    expect(base).toMatch(/\.header:not\(:has\(\.back\)\) \{ ?grid-template-columns: minmax\(min\(100%, ?280px\), ?1fr\) auto;/);
    expect(base).toMatch(/\.players strong \{[^}]*overflow-wrap: break-word/);
    expect(base).not.toContain('overflow-wrap: anywhere');
  });

  it('d10-rk-partiekopf-namen-laptop-gequetscht: am Laptop bleibt der Titel ≥ 280 px breit und höchstens zweizeilig', () => {
    const style = document.createElement('style');
    style.textContent = base;
    const host = document.createElement('div');
    host.style.fontSize = '14px';
    // Kopf so breit wie die Karte am Laptop (1 366 px), dazu absichtlich die alte Reihe aus fünf breiten Knöpfen.
    host.innerHTML = `<div class="header" style="width:1240px">
        <a class="back" style="display:block;width:48px;height:40px"></a>
        <div class="header-main"><span class="players">
          <span class="pl"><strong>spielerin1</strong><span class="elo"> (Elo 1706)</span></span> –
          <span class="pl"><strong>langername2024</strong><span class="elo"> (Elo 1689)</span></span></span>
          <span class="meta"><span>1-0</span><span>Chess.com</span><span>08.10.2026</span></span></div>
        <div class="header-actions">${'<button style="width:200px;height:40px;flex:none">x</button>'.repeat(5)}
          <button class="game-menu" style="width:40px;height:40px">⋮</button></div></div>`;
    document.head.appendChild(style);
    document.body.appendChild(host);
    const main = host.querySelector('.header-main') as HTMLElement;
    const players = host.querySelector('.players') as HTMLElement;
    expect(main.getBoundingClientRect().width).toBeGreaterThanOrEqual(280);
    const lh = parseFloat(getComputedStyle(players).lineHeight);
    expect(players.offsetHeight).toBeLessThanOrEqual(2 * lh + 2);
    host.remove(); style.remove();
  });

  it('d10-rk-partie-handy-ohne-engine-eigene-zeile: am Handy ist „Ohne Engine“ (.wide-only) ausgeblendet', () => {
    const mobile = blockOf(css, '@media (max-width: 768px)');
    expect(mobile).toMatch(/\.wide-only \{ ?display: none; ?\}/);
    expect(base).not.toMatch(/\.wide-only \{ ?display: none/);
  });

  it('Fehler nachspielen (0.969.0): Auswertungsspalte versteckt, Trainer am PC als zweite Spalte, am Handy unter dem Brett', () => {
    expect(base).toMatch(/\.body\.training > \.side-section \{ ?display: none; ?\}/);
    expect(base).toMatch(/\.train-section \{[^}]*flex: 1 1 260px; min-width: 0; max-width: 680px/);
    const pc = blockOf(css, '@media (min-width: 1280px)');
    expect(pc).toContain('.body.training { grid-template-columns: var(--board-size) calc(var(--moves-width) + var(--side-width) + 20px); }');
    expect(pc).toMatch(/\.train-section \{ ?max-height: var\(--board-size\); overflow-y: auto/);
    // Nach der Drei-Spalten-Regel, damit sie gewinnt.
    expect(pc.indexOf('.body.training {')).toBeGreaterThan(pc.indexOf('.body {'));
    const wide = blockOf(css, '@media (min-width: 2400px)');
    expect(wide).toContain('.body.training { grid-template-columns: var(--board-size) calc(var(--moves-width) + 2 * var(--side-width) + 40px); }');
    expect(wide.indexOf('.body.training {')).toBeGreaterThan(wide.indexOf('.body {'));
    const mobile = blockOf(css, '@media (max-width: 768px)');
    expect(mobile).toMatch(/\.train-section \{ ?flex: 0 0 auto; max-width: none; ?\}/);
  });

  it('a1-rk-recap-zeilenlaenge: „Kurz erzählt" bricht nach ~75 Zeichen um', () => {
    expect(cssOf(GameRecapComponent)).toMatch(/\.recap-text \{ ?flex: 1 1 auto; min-width: 0; max-width: 75ch/);
  });
});
