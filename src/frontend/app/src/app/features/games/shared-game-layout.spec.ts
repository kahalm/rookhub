import { SharedGameComponent } from './shared-game.component';
import { GameRecapComponent } from './game-recap.component';
import { mountWithComponentStyles } from '../../testing/contrast';
import { inFrame } from '../../testing/phone-frame';
import { setEinkActive } from '../../core/eink';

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

  it('E-Ink: „Zum Anfang“/„Zum Ende“ sind gesperrt so kräftig wie „Zurück“/„Vor“ (d15)', () => {
    const unmount = mountWithComponentStyles(SharedGameComponent, '<div class="nav">' + ['start', 'prev', 'next', 'end']
      .map(n => `<button class="mat-mdc-button-base mat-mdc-icon-button nav-${n}" disabled></button>`).join('') + '</div>');
    const look = (n: string) => { const s = getComputedStyle(document.querySelector(`.nav > .nav-${n}`)!); return [s.opacity, s.outlineStyle, s.outlineColor, s.outlineWidth]; };
    try {
      expect(look('start')[0]).toBe('0.7');
      setEinkActive(true);
      expect(look('prev')).toEqual(['1', 'dashed', 'rgb(51, 51, 51)', '2px']);
      for (const n of ['start', 'end']) expect(look(n)).withContext(n).toEqual(look('prev'));
    } finally {
      setEinkActive(false);
      unmount();
    }
  });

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

  it('a1-rk-partie-kopf-tablet: 769–1439 px Knöpfe in eigener Zeile, Abzeichen brechen nicht in sich', () => {
    const tablet = blockOf(css, '@media (min-width: 769px) and (max-width: 1439.98px)');
    expect(tablet).withContext('Tablet-Media-Query fehlt').not.toBe('');
    expect(tablet).toMatch(/\.header \{ ?grid-template-columns: auto minmax\(0, ?1fr\);/);
    expect(tablet).toMatch(/\.header-actions \{ ?grid-column: 1 \/ -1; justify-content: flex-start/);
    expect(base).toMatch(/\.meta > span \{ ?white-space: nowrap;/);
  });

  it('d12-rk-analyse-kopfzeile-menue-allein-in-zeile: am Tablet steht das ⋮ fest oben rechts neben dem Titel', async () => {
    const tablet = blockOf(css, '@media (min-width: 769px) and (max-width: 1439.98px)');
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

  describe('Kopf im echten Fenster (d15)', () => {
    const MENU = '<button class="game-menu" style="width:48px;height:48px">⋮</button>';
    const btn = (cls: string, width: number) => `<button class="${cls}" style="width:${width}px;height:40px">x</button>`;
    const REASON = '<p class="analyze-no-engine">Gerade steht keine Engine bereit — versuch es später noch einmal.</p>';
    const PLAYERS = `<span class="pl"><strong>spielerin1</strong><span class="elo"> (Elo 1706)</span></span> –
      <span class="pl"><strong>langername2024</strong><span class="elo"> (Elo 1689)</span></span>`;

    /** Kopf samt „Kurz erzählt“-Kasten mit den Stilen der Seite, gemessen in einem Fenster der Breite `width`. */
    function measure<T>(width: number, actions: string, read: (q: (s: string) => DOMRect, root: HTMLElement) => T): T {
      const cleanup = mountWithComponentStyles(SharedGameComponent, `<div class="shared-page"><div class="viewer"><div class="header">
        <a class="back" style="display:block;width:48px;height:48px"></a>
        <div class="header-main"><span class="players">${PLAYERS}</span><span class="meta"><span>1-0</span></span></div>
        <div class="header-actions">${actions}${MENU}</div></div><div class="kasten" style="margin:0 16px;height:40px"></div></div></div>`);
      try {
        const page = document.querySelector('.shared-page')!.parentElement as HTMLElement;
        return inFrame(page, width, root => read(s => root.querySelector(s)!.getBoundingClientRect(), root), 900);
      } finally { cleanup(); }
    }

    it('820 px: der Sperrgrund steht unter seinem Knopf, höchstens zweizeilig', () => {
      const m = measure(820, btn('blind', 148) + btn('room', 220)
        + `<div class="analyze-wrap">${btn('analyze', 181)}${REASON}</div>` + btn('sum', 230), q => ({ b: q('.analyze'), r: q('.analyze-no-engine') }));
      expect(m.r.left).toBeCloseTo(m.b.left, 0);
      expect(m.r.top).toBeGreaterThanOrEqual(m.b.bottom);
      expect(m.r.height).toBeLessThanOrEqual(2 * 12 * 1.6);
      expect(m.r.width).toBeLessThanOrEqual(280);
    });

    for (const width of [1366, 1920]) {
      it(`${width} px: mit Sperrgrund steht „Partie analysieren“ 8 px neben beiden Nachbarn`, () => {
        const m = measure(width, btn('room', 220) + `<div class="analyze-wrap"><button class="analyze" style="min-width:181px;height:40px">x</button>${REASON}</div>` + btn('sum', 230),
          q => ({ l: q('.room'), b: q('.analyze'), r: q('.sum'), reason: q('.analyze-no-engine') }));
        expect(m.b.left - m.l.right).toBeCloseTo(8, 0);
        expect(m.r.left - m.b.right).toBeCloseTo(8, 0);
        expect(m.reason.height).toBeLessThanOrEqual(2 * 12 * 1.6);
      });
    }

    it('820 px: der wartende Status steht auf der Mitte der Knöpfe', () => {
      const m = measure(820, btn('blind', 148) + '<span class="wait" style="display:inline-block;height:18px">Zusammenfassung …</span>',
        q => ({ b: q('.blind'), w: q('.wait') }));
      expect(Math.abs((m.b.top + m.b.bottom) / 2 - (m.w.top + m.w.bottom) / 2)).toBeLessThanOrEqual(1);
    });

    it('390 px: steht nur „Zusammenfassung anfordern“ im Kopf, rückt das Symbol neben das ⋮; mit weiterem Knopf bleibt es darunter', () => {
      const SUM = '<app-club-summary-link style="display:contents"><button class="summary-request compact" style="width:44px;height:44px;padding:0;border:0">✦</button></app-club-summary-link>';
      const at = (actions: string, width = 390) => measure(width, actions, (q, root) => {
        // Der Knopf gehört einer Kind-Komponente und trägt deren Kennung, nicht die der Partieseite.
        const sum = root.querySelector('.summary-request')!;
        sum.getAttributeNames().filter(n => n.startsWith('_ngcontent')).forEach(n => sum.removeAttribute(n));
        return { sum: q('.summary-request'), menu: q('.game-menu'), title: q('.players'), main: q('.header-main'), header: q('.header') };
      });
      const mid = (r: DOMRect) => (r.top + r.bottom) / 2;
      const alone = at(btn('blind wide-only', 148) + SUM);
      expect(Math.abs(mid(alone.sum) - mid(alone.menu))).toBeLessThanOrEqual(5);
      expect(alone.main.right).toBeLessThanOrEqual(alone.sum.left);
      expect(alone.header.bottom - alone.main.bottom).withContext('keine 44-px-Zeile unter dem Titel').toBeLessThanOrEqual(20);
      const withMore = at(SUM + btn('mistakes', 200));
      expect(withMore.sum.top).toBeGreaterThanOrEqual(withMore.main.bottom);
      expect(at(SUM, 300).sum.top).withContext('unter 320 px').toBeGreaterThanOrEqual(at(SUM, 300).main.bottom - 8);
    });

    it('1366 px, vier Knöpfe: Titel einzeilig, ⋮ auf seiner Höhe, alle Knöpfe in einer Zeile', () => {
      const m = measure(1366, btn('b1', 148) + btn('b2', 220) + btn('b3', 230) + btn('b4', 254),
        (q, root) => ({ title: q('.players'), menu: q('.game-menu'),
          tops: ['.b1', '.b2', '.b3', '.b4'].map(s => Math.round(root.querySelector(s)!.getBoundingClientRect().top)) }));
      expect(m.title.height).toBeLessThan(40);
      expect(m.menu.top).toBeLessThan(m.title.bottom);
      expect(new Set(m.tops).size).toBe(1);
      expect(m.tops[0]).toBeGreaterThanOrEqual(m.title.bottom);
    });

    it('1366 × 768, zwei Knöpfe: Kopf, Brett und Blätterleiste passen unter der Kopfleiste (64 px) ins Fenster', () => {
      const cleanup = mountWithComponentStyles(SharedGameComponent, `<div class="shared-page"><div class="viewer"><div class="header">
        <a class="back" style="display:block;width:48px;height:48px"></a>
        <div class="header-main"><span class="players">${PLAYERS}</span><span class="meta"><span>1-0</span></span></div>
        <div class="header-actions">${btn('b1', 148)}${btn('b2', 254)}${MENU}</div></div>
        <div class="body"><div class="board-section"><div class="board-wrap" style="aspect-ratio:1"></div><div class="nav" style="height:44px"></div></div></div></div></div>`);
      try {
        const page = document.querySelector('.shared-page')!.parentElement as HTMLElement;
        const m = inFrame(page, 1366, root => {
          root.ownerDocument.body.style.margin = '64px 0 0';
          return { board: root.querySelector('.board-wrap')!.getBoundingClientRect(), nav: root.querySelector('.nav')!.getBoundingClientRect() };
        }, 768);
        expect(m.board.width).toBeGreaterThanOrEqual(440);
        expect(m.nav.bottom).toBeLessThanOrEqual(768);
      } finally { cleanup(); }
    });

    for (const width of [320, 390]) {
      it(`${width} px: der Hauptknopf reicht bis zur Kante des Textkastens und überdeckt das ⋮ nicht`, () => {
        const m = measure(width, '<button class="mistakes" style="height:40px">Eigene Fehler nachspielen</button>',
          q => ({ b: q('.mistakes'), k: q('.kasten'), menu: q('.game-menu') }));
        expect(m.b.right).toBeCloseTo(m.k.right, 0);
        expect(m.b.left).toBeCloseTo(m.k.left, 0);
        expect(m.b.top).toBeGreaterThanOrEqual(m.menu.bottom);
      });
    }
  });

  describe('Brett, Zugliste und Kästen im echten Fenster (d16)', () => {
    /** Seite mit Brettspalte (Werkzeugzeile 24 px + Brett + Leiste 44 px), langer Zugliste und drei Kästen. */
    function page<T>(width: number, read: (q: (s: string) => DOMRect, root: HTMLElement) => T, o: { training?: boolean; finger?: boolean } = {}): T {
      const main = o.training ? '<div class="train-section"><app-mistakes-trainer style="display:block;height:200px"></app-mistakes-trainer></div>'
        : '<div class="moves-section"><app-move-list><div class="last" style="height:1800px"></div></app-move-list></div>';
      const cleanup = mountWithComponentStyles(SharedGameComponent, `<div class="shared-page"><div class="viewer"><div class="header"><a class="back" style="display:block;width:48px;height:48px"></a><div class="header-main"><span class="players">A – B</span></div>
        <div class="header-actions"><app-club-summary-link><button class="summary-request compact" style="width:44px;height:44px"></button></app-club-summary-link>
          ${o.training ? '' : '<button class="mistakes" style="height:40px">Fehler</button>'}<button class="game-menu" style="width:48px;height:48px"></button></div></div>
        <div class="recap" style="height:60px"></div>
        <div class="body${o.training ? ' training' : ''}">
          <div class="board-section"><div class="board-wrap"><div style="height:calc(var(--board-size) + 24px)"></div></div><div class="nav" style="height:44px"></div></div>${main}
          <div class="side-section"><div class="review-slot" style="height:900px">a</div><div class="pr-slot" style="height:60px">b</div><div class="similar-slot" style="height:60px">c</div></div>
        </div></div></div>`);
      try {
        const host = document.querySelector('.shared-page')!.parentElement as HTMLElement;
        return inFrame(host, width, root => {
          root.ownerDocument.body.style.margin = '0';
          return read(s => root.querySelector(s)!.getBoundingClientRect(), root);
        }, 900, o.finger);
      } finally { cleanup(); }
    }

    for (const width of [820, 1366, 1920, 2560]) {
      it(`${width} px: die Zugliste reicht bis zur Unterkante der Brettspalte und rollt in sich`, () => {
        const m = page(width, (q, root) => ({ moves: q('.moves-section'), board: q('.board-section'),
          rolls: root.querySelector('.moves-section')!.scrollHeight > root.querySelector('.moves-section')!.clientHeight }));
        expect(m.moves.top).toBeCloseTo(m.board.top, 0);
        expect(Math.abs(m.moves.bottom - m.board.bottom)).toBeLessThanOrEqual(1);
        expect(m.rolls).toBeTrue();
      });
    }

    it('820 px: die Zugliste endet an der Kante der Kästen darunter', () => {
      const m = page(820, q => ({ moves: q('.moves-section'), box: q('.similar-slot') }));
      expect(Math.abs(m.moves.right - m.box.right)).toBeLessThanOrEqual(2);
    });

    for (const [width, last] of [[1366, '.review-slot'], [1920, '.review-slot'], [2560, '.similar-slot']] as const) {
      for (const finger of [false, true]) {
        it(`${width} px, ${finger ? 'überlagerter' : 'klassischer'} Rollbalken: die Kästen enden an der Inhaltskante`, () => {
          const m = page(width, (q, root) => ({ box: q(last), recap: q('.recap'), viewer: q('.viewer'), side: q('.side-section'),
            over: root.querySelector('.side-section')!.scrollWidth - root.querySelector('.side-section')!.clientWidth }), { finger });
          expect(Math.abs(m.box.right - m.recap.right)).toBeLessThanOrEqual(2);
          expect(m.side.right).toBeLessThanOrEqual(m.viewer.right);
          expect(m.over).toBeLessThanOrEqual(0);
        });
      }
    }

    it('390 px: Kästen fluchten mit dem Hauptknopf, unter dem letzten Zug bleiben 16 px, kein eigener Rollkasten', () => {
      const m = page(390, (q, root) => ({ box: q('.review-slot'), btn: q('.mistakes'), sum: q('.summary-request'), last: q('.last'), moves: q('.moves-section'), viewer: q('.viewer'),
        overflow: getComputedStyle(root.querySelector('.moves-section')!).overflowY, width: root.ownerDocument.documentElement.scrollWidth }));
      expect(m.box.left).toBeCloseTo(m.sum.left, 0);
      expect(m.box.right).toBeCloseTo(m.btn.right, 0);
      expect(m.viewer.bottom - m.last.bottom).toBeGreaterThanOrEqual(16);
      expect(m.moves.height).toBeGreaterThanOrEqual(1800);
      expect(m.overflow).toBe('visible');
      expect(m.width).toBe(390);
    });

    it('390 px im Training: Trainer mit Abstand zum Kartenrand, „Zusammenfassung anfordern“ erst nach dem Beenden wieder da', () => {
      const m = page(390, q => ({ trainer: q('app-mistakes-trainer'), viewer: q('.viewer'), sum: q('.summary-request'), header: q('.header'), main: q('.header-main') }), { training: true });
      expect(m.trainer.left - m.viewer.left).toBeGreaterThanOrEqual(12);
      expect(m.viewer.right - m.trainer.right).toBeGreaterThanOrEqual(12);
      expect(m.viewer.bottom - m.trainer.bottom).toBeGreaterThanOrEqual(12);
      expect(m.sum.width).toBe(0);
      expect(m.header.right - m.main.right).withContext('kein Platz für den ausgeblendeten Knopf').toBeCloseTo(52, 0);
      expect(page(390, q => q('.summary-request').width)).toBe(44);
      expect(page(1366, q => q('.summary-request').width, { training: true })).withContext('breit bleibt er').toBe(44);
    });

    it('Zugleiste: Anfang, zurück, vor, Ende, Engine, „+“, ⋮ — am Handy nicht breiter als das Brett', () => {
      const names = ['start', 'prev', 'next', 'end'].map(n => `<button class="mat-mdc-icon-button nav-${n}" style="height:40px"></button>`).join('')
        + '<button class="mat-mdc-icon-button live-toggle" style="width:40px;height:40px"></button><app-mark-position-button class="nav-mark"><button style="width:36px;height:40px"></button></app-mark-position-button>'
        + '<app-position-menu class="nav-menu"><button style="width:36px;height:40px"></button></app-position-menu>';
      const cleanup = mountWithComponentStyles(SharedGameComponent, `<div class="viewer"><div class="board-section"><div class="nav">${names}</div></div></div>`);
      try {
        const host = document.querySelector('.viewer')!.parentElement as HTMLElement;
        for (const width of [390, 1366]) {
          const m = inFrame(host, width, root => {
            const nav = root.querySelector('.nav')!;
            return { order: Array.from(nav.children).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
              .map(e => e.className.replace('mat-mdc-icon-button ', '')), over: nav.scrollWidth - nav.clientWidth };
          });
          expect(m.order).toEqual(['nav-start', 'nav-prev', 'nav-next', 'nav-end', 'live-toggle', 'nav-mark', 'nav-menu']);
          expect(m.over).toBeLessThanOrEqual(0);
        }
      } finally { cleanup(); }
    });
  });

  it('d15-rk-partieseite-seitenspalte-ohne-scrollhinweis: Schatten in Kartenfarbe ab 1280 px, darunter keiner', () => {
    expect(blockOf(css, '@media (min-width: 1280px)')).toMatch(/\.side-section \{[^}]*--rh-scroll-bg: ?var\(--mat-sys-surface-container-low\)/);
    expect(blockOf(css, '@media (max-width: 1279.98px)')).toMatch(/\.side-section \{ ?background: none/);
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
    expect(mobile).toMatch(/\.train-section \{ ?flex: 0 0 auto; max-width: none; padding: 0 16px; ?\}/);
  });

  it('a1-rk-recap-zeilenlaenge: „Kurz erzählt" bricht nach ~75 Zeichen um', () => {
    expect(cssOf(GameRecapComponent)).toMatch(/\.recap-text \{ ?flex: 1 1 auto; min-width: 0; max-width: 75ch/);
  });
});
