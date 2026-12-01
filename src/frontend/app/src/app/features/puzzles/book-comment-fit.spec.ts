import { BookCommentFit, COMMENT_FIT_MIN_PX } from './book-comment-fit';

/**
 * Zweispaltiger Buch-Löser (Wunsch 2026-12-01): der Kommentar wächst, bis die Seitenspalte so hoch ist wie die
 * Brett-Spalte; erst darüber scrollt er und „Im Fenster lesen“ erscheint. Nachgebaut mit festen Höhen, gemessen im
 * echten Layout des Testbrowsers.
 */
describe('BookCommentFit (Kommentar so hoch wie das Brett)', () => {
  let host: HTMLElement;
  let single = false;

  /** Brett-Spalte `boardH` hoch; Seitenspalte = Karte (200) + Kommentar mit `lines` Zeilen à 20 px + Status-Karte (150). */
  function build(boardH: number, lines: number): HTMLElement {
    host = document.createElement('div');
    host.innerHTML = `
      <div style="display:flex;align-items:flex-start;width:800px">
        <div class="board-section" style="height:${boardH}px;width:400px"></div>
        <div class="info-section" style="display:flex;flex-direction:column;width:300px">
          <div style="height:200px"></div>
          <section class="ctx-comment-block"><div class="ctx-comment-text"
            style="max-height:var(--rh-comment-max,none);overflow-y:auto;line-height:20px;font-size:14px">
            ${Array.from({ length: lines }, () => '<div style="height:20px">x</div>').join('')}</div></section>
          <div style="height:150px"></div>
        </div>
      </div>`;
    document.body.appendChild(host);
    return host.querySelector('.info-section') as HTMLElement;
  }
  const fit = () => new BookCommentFit(() => host, () => single);

  afterEach(() => { host?.remove(); single = false; });

  it('kurzer Kommentar: ganz sichtbar, kein Fenster-Link', () => {
    const info = build(800, 3);
    const f = fit();
    f.measure();
    expect(f.overflowing()).toBeFalse();
    expect((info.querySelector('.ctx-comment-text') as HTMLElement).offsetHeight).toBe(60);
  });

  it('langer Kommentar, der neben das Brett passt: ganz sichtbar statt gekürzt', () => {
    const info = build(800, 20);   // 400 px Text + 350 px Karten ≤ 800 px Brett
    const f = fit();
    f.measure();
    expect(f.overflowing()).toBeFalse();
    expect((info.querySelector('.ctx-comment-text') as HTMLElement).offsetHeight).toBe(400);
  });

  it('zu langer Kommentar: Seitenspalte endet mit dem Brett, Text scrollt, Fenster-Link', () => {
    const info = build(800, 60);   // 1200 px Text
    const f = fit();
    f.measure();
    expect(info.style.getPropertyValue('--rh-comment-max')).toBe('450px');   // 800 − 200 − 150
    expect(f.overflowing()).toBeTrue();
    expect(info.offsetHeight).toBe(800);
  });

  it('kaum Platz neben dem Brett: Text behält die Mindesthöhe, die Spalte darf höher werden', () => {
    const info = build(300, 60);
    const f = fit();
    f.measure();
    expect(info.style.getPropertyValue('--rh-comment-max')).toBe(`${COMMENT_FIT_MIN_PX}px`);
    expect(f.overflowing()).toBeTrue();
    expect(info.offsetHeight).toBeGreaterThan(300);
  });

  it('einspaltig: misst nicht, räumt die Höhe weg (feste Kürzung nach Zeichenzahl gilt)', () => {
    const info = build(800, 60);
    info.style.setProperty('--rh-comment-max', '450px');
    single = true;
    const f = fit();
    f.measure();
    expect(info.style.getPropertyValue('--rh-comment-max')).toBe('');
    expect(f.overflowing()).toBeFalse();
  });
});
