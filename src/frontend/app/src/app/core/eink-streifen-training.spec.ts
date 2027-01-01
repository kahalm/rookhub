import { Component, Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { AppComponent } from '../app.component';
import { CalcResultCardComponent } from '../features/courses/calc/calc-result-card.component';
import { CalculationComponent } from '../features/courses/calc/calculation.component';
import { CourseBrowseComponent } from '../features/courses/course-browse.component';
import { CourseDetailComponent } from '../features/courses/course-detail.component';
import { FlashcardBoardComponent } from '../features/courses/flashcards/flashcard-board.component';
import { EbookListComponent } from '../features/ebooks/ebook-list.component';
import { BoardMarksComponent } from '../features/puzzles/board-marks.component';
import { BookBoardHintComponent } from '../features/puzzles/book-board-hint.component';
import { BookCommentBlockComponent } from '../features/puzzles/book-comment-block.component';
import { BookContextCardComponent } from '../features/puzzles/book-context-card.component';
import { CommentDialogComponent } from '../features/puzzles/comment-dialog.component';
import { EndlessConfigComponent } from '../features/puzzles/endless-config.component';
import { EndlessPuzzleComponent } from '../features/puzzles/endless-puzzle.component';
import { PuzzleStatusCardComponent } from '../features/puzzles/puzzle-status-card.component';
import { PuzzleYourTurnComponent } from '../features/puzzles/puzzle-your-turn.component';
import { PuzzleComponent } from '../features/puzzles/puzzle.component';
import { WoodpeckerListComponent } from '../features/woodpecker/woodpecker-list.component';
import { WorksheetPrintComponent } from '../features/worksheets/worksheet-print.component';
import { MoveListComponent } from '../shared/pgn-viewer/move-list.component';
import { CommentPartsComponent } from '../shared/reading/comment-parts.component';
import { mountWithComponentStyles } from '../testing/contrast';
import { inFrame } from '../testing/phone-frame';
import { setEinkActive } from './eink';
import { SUPPORTED_LANGS } from './locale.service';

/** E-Ink-Regeln der Trainingsseiten (Streifen-Nachrunde d16) an den echten gekapselten Stilen, wie `eink-components.spec.ts`. */
describe('_eink.scss, Streifen-Nachrunde: Training', () => {
  const BLACK = 'rgb(0, 0, 0)';
  const WHITE = 'rgb(255, 255, 255)';
  const GREY = 'rgb(51, 51, 51)';
  const cleanup: (() => void)[] = [];
  afterEach(() => {
    while (cleanup.length) cleanup.pop()!();
    setEinkActive(false);
  });

  function mount(cmp: Type<unknown>, html: string): HTMLElement[] {
    cleanup.push(mountWithComponentStyles(cmp, html));
    return Array.from(document.querySelectorAll<HTMLElement>('[data-t]'));
  }
  const css = (e: Element, pseudo?: string) => getComputedStyle(e, pseudo);
  const name = (e: Element) => e.tagName + '.' + e.className;

  function einkRules(): string {
    return Array.from(document.styleSheets).flatMap(s => {
      try { return Array.from(s.cssRules).map(r => r.cssText).filter(t => t.includes('html.eink')); } catch { return []; }
    }).join('\n');
  }

  function expectOutline(e: Element, width: string, offset: string): void {
    expect(css(e).outlineStyle).withContext(name(e)).toBe('solid');
    expect(css(e).outlineWidth).withContext(name(e)).toBe(width);
    expect(css(e).outlineOffset).withContext(name(e)).toBe(offset);
    expect(css(e).backgroundColor).withContext(name(e)).toBe(WHITE);
  }

  const SECONDARY: { id: string; cmp: Type<unknown>; html: string }[] = [
    { id: 'browse-zugnummer-blass', cmp: CourseBrowseComponent,
      html: '<app-course-browse><span data-t class="move-no">19.</span><p data-t class="sub">a<span data-t class="dot">·</span></p><div data-t class="cmt-variation-bar">b</div></app-course-browse>' },
    { id: 'kalkulation-nebentext', cmp: CalcResultCardComponent,
      html: '<span data-t class="calc-review-chip"><mat-icon data-t>star</mat-icon>Noch nicht festgelegt</span>' },
    { id: 'endlos-nebentexte (Start)', cmp: EndlessConfigComponent,
      html: `<app-endless-config><div class="config-fields"><div class="worst-tags-row"><span data-t class="worst-tags-hint">a</span></div></div>
        <span data-t class="phase-detail">b</span><button data-t class="adv-toggle">c</button><span data-t class="theme-presets-label">d</span>
        <p data-t class="session-count">e</p><div data-t class="resume-info">f</div><span data-t class="config-lives-label">g</span>
        <p data-t class="shared-settings-note">h</p></app-endless-config>` },
    { id: 'endlos-nebentexte (Lauf) / -statusleiste (Symbole)', cmp: EndlessPuzzleComponent,
      html: `<app-endless-puzzle><span data-t class="stat-label">a</span><label data-t class="depth-control">b</label>
        <span class="qs-pill"><mat-icon data-t>star</mat-icon></span></app-endless-puzzle>` },
    { id: 'endlos-nebentexte (Puzzle-Löser)', cmp: PuzzleComponent, html: '<app-puzzle><span data-t class="stat-label">a</span></app-puzzle>' },
    { id: 'Status-Karte der Löser', cmp: PuzzleStatusCardComponent,
      html: '<app-puzzle-status-card><p data-t class="psc-hint">a</p><mat-icon data-t class="timer-icon">timer</mat-icon></app-puzzle-status-card>' },
    { id: 'Uhr am Zug', cmp: PuzzleYourTurnComponent, html: '<app-puzzle-your-turn><mat-icon data-t class="timer-icon">timer</mat-icon></app-puzzle-your-turn>' },
    { id: 'Kapitelzeile der Kontext-Karte', cmp: BookContextCardComponent,
      html: '<app-book-context-card><p data-t class="meta-chapter">a</p></app-book-context-card>' },
    { id: 'kommentar-symbol(-blass)', cmp: BookCommentBlockComponent,
      html: `<app-book-comment-block><div class="ctx-comment"><mat-icon data-t>chat</mat-icon></div><div data-t class="cmt-variation-bar">a</div>
        <p data-t class="ctx-offline-lang">b</p></app-book-comment-block>` },
  ];
  for (const c of SECONDARY) {
    it(`d16-rk-eink2-${c.id}: deckend in #333, nur im Modus`, () => {
      const els = mount(c.cmp, c.html);
      const faded = (e: HTMLElement) => css(e).color !== GREY || css(e).opacity !== '1';
      expect(els.length).toBeGreaterThan(0);
      for (const e of els) expect(faded(e)).withContext(name(e)).toBeTrue();
      setEinkActive(true);
      for (const e of els) expect(faded(e)).withContext(name(e)).toBeFalse();
    });
  }

  it('Symbol in „Im Fenster lesen“ behält die Knopffarbe, die festgelegte Wahl der Kalkulation ist schwarz', () => {
    const [button, icon] = mount(BookCommentBlockComponent, `<app-book-comment-block><div class="ctx-comment"><div class="ctx-comment-body">
      <button data-t class="ctx-comment-expand"><mat-icon data-t>open_in_full</mat-icon></button></div></div></app-book-comment-block>`);
    setEinkActive(true);
    expect(css(icon).color).toBe(css(button).color);
    cleanup.pop()!();
    for (const e of mount(CalcResultCardComponent, '<span data-t class="calc-review-chip calc-review-chip--set">a</span><button data-t class="calc-result-btn calc-result-btn--set">b</button>')) {
      expect(css(e).color).withContext(name(e)).toBe(BLACK);
    }
  });

  it('d16-rk-eink2-kursseite-abzeichen-ohne-rahmen: weiß mit 1-px-Umriss in Schriftfarbe, Maße gleich', () => {
    const els = mount(CourseDetailComponent, `<app-course-detail><span data-t class="badge badge--calc">a</span><span data-t class="badge badge--theme">b</span>
      <span data-t class="badge">c</span><span data-t class="badge badge--tag">d</span><span data-t class="count-badge">3</span></app-course-detail>`);
    const size = () => els.map(e => [e.offsetWidth, e.offsetHeight]);
    const before = size();
    for (const e of els) expect(css(e).outlineStyle).withContext(name(e)).toBe('none');
    setEinkActive(true);
    for (const e of els) {
      expectOutline(e, '1px', '-1px');
      expect(css(e).outlineColor).withContext(name(e)).toBe(css(e).color);
    }
    expect(size()).toEqual(before);
  });

  it('d16-rk-eink2-kapitelzeilen-trennlinie: 1 px schwarz, erste Zeile ohne', () => {
    const [first, second] = mount(CourseDetailComponent, '<app-course-detail><ul class="chapter-list"><li data-t class="chapter">a</li><li data-t class="chapter">b</li></ul></app-course-detail>');
    expect(css(second).borderTopColor).not.toBe(BLACK);
    setEinkActive(true);
    expect(css(second).borderTopColor).toBe(BLACK);
    expect(css(second).borderTopWidth).toBe('1px');
    expect(css(first).borderTopWidth).toBe('0px');
  });

  it('d16-rk-eink2-kalk-eingefroren-rahmen: 2-px-Umriss nach innen, Höhe gleich, Fokusrahmen 3 px', () => {
    const [b] = mount(CalculationComponent, '<button data-t type="button" class="calc-frozen">x</button>');
    const before = b.offsetHeight;
    setEinkActive(true);
    expectOutline(b, '2px', '-2px');
    expect(css(b).outlineColor).toBe(BLACK);
    expect(css(b).color).toBe(BLACK);
    expect(b.offsetHeight).toBe(before);
    b.focus({ focusVisible: true } as FocusOptions);
    expect(css(b).outlineWidth).toBe('3px');
    expect(css(b).outlineOffset).toBe('2px');
  });

  const COMMENT_MOVES: { cmp: Type<unknown>; wrap: (moves: string) => string }[] = [
    { cmp: BookCommentBlockComponent, wrap: m => `<div class="ctx-comment"><p>${m}</p></div>` },
    { cmp: CommentDialogComponent, wrap: m => `<div class="cd-body"><p>${m}</p></div>` },
    { cmp: CourseBrowseComponent, wrap: m => `<div class="comment-card"><p>${m}</p></div>` },
    { cmp: MoveListComponent, wrap: m => `<div class="comment-intro">${m}</div>` },
    { cmp: CommentPartsComponent, wrap: m => `<p>${m}</p>` },
  ];
  for (const c of COMMENT_MOVES) {
    it(`d16-rk-eink2-kommentarzug-chips: Zug weiß mit 2-px-Umriss, Breite gleich (${c.cmp.name})`, () => {
      const [move] = mount(c.cmp, c.wrap('<button data-t type="button" class="cmt-move">1.Sfh4</button>'));
      const width = move.getBoundingClientRect().width;
      expect(css(move).outlineStyle).toBe('none');
      setEinkActive(true);
      expectOutline(move, '2px', '-2px');
      expect(css(move).outlineColor).toBe(BLACK);
      expect(move.getBoundingClientRect().width).toBeCloseTo(width, 1);
      move.focus({ focusVisible: true } as FocusOptions);
      expect(css(move).outlineWidth).toBe('3px');
    });
  }

  it('d16-rk-eink2-kommentarzug-chips: der aktive Zug bleibt gefüllt, Zeilen mit Zügen so hoch wie ohne', () => {
    const [plain, chips, active] = mount(BookCommentBlockComponent, `<div class="ctx-comment"><div class="ctx-comment-body"><p data-t>Nur Text</p>
      <p data-t>Text <button type="button" class="cmt-move">1.Sfh4</button></p><p><button data-t type="button" class="cmt-move active">2.Txf1+</button></p></div></div>`);
    setEinkActive(true);
    expect(chips.getBoundingClientRect().height).toBeCloseTo(plain.getBoundingClientRect().height, 1);
    expect(css(active).backgroundColor).not.toBe(WHITE);
    expect(css(active).outlineStyle).toBe('none');
  });

  it('d16-rk-eink2-tipp-melden-rahmen: auch gemeldet weiß mit 2-px-Rahmen wie der Tipp-Knopf', () => {
    for (const cmp of [BookBoardHintComponent, PuzzleComponent, EndlessPuzzleComponent]) {
      const els = mount(cmp, '<button data-t class="board-hint-flag">a</button><button data-t class="board-hint-flag flagged">b</button>');
      setEinkActive(false);
      for (const e of els) expect(css(e).borderTopWidth).withContext(name(e)).toBe('1px');
      setEinkActive(true);
      for (const e of els) {
        for (const side of ['top', 'right', 'bottom', 'left']) {
          expect(css(e).getPropertyValue(`border-${side}-width`)).withContext(name(e)).toBe('2px');
          expect(css(e).getPropertyValue(`border-${side}-color`)).withContext(name(e)).toBe(BLACK);
        }
        expect(css(e).backgroundColor).withContext(name(e)).toBe(WHITE);
      }
      cleanup.pop()!();
    }
  });

  it('d16-rk-eink2-schnellstart-hervorhebung: Eintrag ohne Tönung und Haarlinie, nur der Fokusrahmen', () => {
    const [item] = mount(AppComponent, '<a data-t href="#" class="qs-item">Endlos</a>');
    item.focus({ focusVisible: true } as FocusOptions);
    expect(css(item).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    setEinkActive(true);
    expect(css(item).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(css(item).borderTopColor).toBe('rgba(0, 0, 0, 0)');
    expect(css(item).outlineWidth).toBe('3px');
    expect(einkRules()).toMatch(/\.qs-item:is\(:hover, :focus-visible\)/);
  });

  it('d16-rk-eink2-auswahlring-gruen: Ring schwarz ohne Schatten, mindestens so breit wie der Kreis darunter', () => {
    const fixture = TestBed.createComponent(BoardMarksComponent);
    fixture.componentRef.setInput('orientation', 'white');
    fixture.componentRef.setInput('selected', 'e4');
    const host = fixture.nativeElement as HTMLElement;
    host.style.cssText = 'display: block; position: relative; width: 448px; height: 448px';
    fixture.detectChanges();
    const ring = host.querySelector('.viz-select-overlay')!;
    expect(css(ring).borderTopColor).toBe('rgb(21, 120, 27)');
    setEinkActive(true);
    expect(css(ring).borderTopColor).toBe(BLACK);
    expect(css(ring).boxShadow).toBe('none');
    expect(parseFloat(css(ring).borderTopWidth)).toBeGreaterThanOrEqual(448 / 8 / 16);
  });

  it('d16-rk-eink2-endlos-statusleiste: weiß mit 2-px-Rahmen, Uhr schwarz gerahmt, passt in die Karte bei 480 px', () => {
    const [bar, clock, low] = mount(EndlessPuzzleComponent, `<app-endless-puzzle><div class="info-section"><div data-t class="quick-stats">
      <span data-t class="qs-pill qs-clock">2:58</span><span data-t class="qs-pill qs-clock low">0:12</span><span class="qs-pill">1542</span>
      <div class="qs-hearts"><span class="heart-sm">x</span></div></div></div></app-endless-puzzle>`);
    expect(css(bar).borderTopWidth).toBe('0px');
    setEinkActive(true);
    expect(css(bar).borderTopWidth).toBe('2px');
    expect(css(bar).borderTopColor).toBe(BLACK);
    expect(css(bar).backgroundColor).toBe(WHITE);
    expect(css(clock).borderTopColor).toBe(BLACK);
    expect(css(clock).borderTopWidth).toBe('1px');
    expect(css(low).borderTopWidth).toBe('2px');
    const over = inFrame(bar.closest('app-endless-puzzle') as HTMLElement, 480, root => {
      const b = root.querySelector('.quick-stats')!;
      return b.scrollWidth - b.clientWidth;
    });
    expect(over).toBeLessThanOrEqual(0);
  });

  it('d16-rk-eink2-endlos-regler-bahn: eigene Bahn weiß mit schwarzem Umriss statt der des Browsers', () => {
    const [input] = mount(EndlessPuzzleComponent, '<app-endless-puzzle><label class="depth-control"><input data-t type="range" min="1" max="24" value="16"></label></app-endless-puzzle>');
    expect(css(input).appearance).not.toBe('none');
    setEinkActive(true);
    expect(css(input).appearance).toBe('none');
    expect(input.offsetWidth).toBe(100);
    expect(input.offsetHeight).toBe(20);
    const rules = einkRules();
    expect(rules).toMatch(/::-webkit-slider-runnable-track \{[^}]*border: var\(--eink-line\) solid var\(--mat-sys-outline\)/);
    expect(rules).toMatch(/::-webkit-slider-thumb \{[^}]*background: var\(--mat-sys-outline\)/);
  });

  it('d16-rk-eink2-endlos-trennlinie: 2 px schwarz, nur im Modus', () => {
    const [row] = mount(EndlessConfigComponent, '<app-endless-config><div data-t class="adv-row">a</div></app-endless-config>');
    expect(css(row).borderTopWidth).toBe('1px');
    setEinkActive(true);
    expect(css(row).borderTopWidth).toBe('2px');
    expect(css(row).borderTopColor).toBe(BLACK);
  });

  it('d16-rk-eink2-woodpecker-status-rahmen: Abzeichen mit 1-px-Rahmen in Schriftfarbe', () => {
    // :host-context steht im gekapselten Stil mit der Kennung des Wirts.
    const els = mount(WoodpeckerListComponent, '<span data-t class="chip">Läuft</span><span data-t class="chip done">Abgeschlossen</span>');
    for (const e of els) expect(css(e).borderTopWidth).toBe('0px');
    setEinkActive(true);
    for (const e of els) {
      expect(css(e).borderTopWidth).toBe('1px');
      expect(css(e).borderTopColor).toBe(css(e).color);
    }
  });

  it('d16-rk-eink2-lesestand-balken-umriss: Rahmen liegt vor den Balken der echten Material-Leiste', () => {
    @Component({ standalone: true, imports: [MatProgressBarModule],
      template: '<a class="eb-cover" style="display:block;position:relative;width:64px;height:96px;overflow:hidden"><mat-progress-bar class="eb-progress" style="position:absolute;left:0;right:0;bottom:0" mode="determinate" [value]="40" /></a>' })
    class CoverHost {}
    mount(EbookListComponent, '');
    const fixture = TestBed.createComponent(CoverHost);
    fixture.detectChanges();
    const bar = (fixture.nativeElement as HTMLElement).querySelector('mat-progress-bar') as HTMLElement;
    setEinkActive(true);
    expect(css(bar).outlineStyle).toBe('none');
    expect(bar.getBoundingClientRect().height).toBe(6);
    expect(bar.querySelector('.mdc-linear-progress__bar')!.getBoundingClientRect().height).toBe(6);
    const frame = css(bar, '::after');
    expect([frame.position, frame.zIndex, frame.borderTopWidth, frame.borderTopColor]).toEqual(['absolute', '1', '1px', BLACK]);
    expect([frame.width, frame.height]).toEqual(['62px', '4px']);
  });

  it('d16-rk-eink2-druckvorschau-brettrahmen: Rahmen am Brett statt um die Koordinaten, nichts abgeschnitten', () => {
    for (const theme of ['bw', 'brown']) {
      @Component({ standalone: true, imports: [FlashcardBoardComponent],
        template: `<app-flashcard-board class="ws-board" fen="8/8/8/8/8/8/8/4K2k w - - 0 1" boardTheme="${theme}" [coordinates]="true" />` })
      class PrintHost {}
      const [task] = mount(WorksheetPrintComponent, '<div data-t class="ws-task" style="width: 200px"></div>');
      const fixture = TestBed.createComponent(PrintHost);
      fixture.detectChanges();
      task.appendChild(fixture.nativeElement);
      (fixture.nativeElement as HTMLElement).style.width = '100%';
      setEinkActive(true);
      const svg = task.querySelector('svg')!;
      const edge = task.querySelector('.fb-frame, .fb-edge') as SVGRectElement;
      expect(css(svg).outlineStyle).withContext(theme).toBe('none');
      expect(css(svg).overflow).withContext(theme).toBe('visible');
      expect(css(edge).stroke).withContext(theme).toBe(BLACK);
      expect(css(edge).strokeWidth).withContext(theme).toBe('2px');
      const box = edge.getBoundingClientRect(), clip = task.getBoundingClientRect();
      const field = task.querySelector('rect.fb-l')!.getBoundingClientRect();
      // Die äußere Strichhälfte (1 px) rechts vom letzten Feld bleibt innerhalb des abschneidenden Kastens.
      expect(field.left - clip.left).withContext(theme).toBeGreaterThan(1);
      expect(clip.right - (field.left + 8 * field.width)).withContext(theme).toBeGreaterThanOrEqual(0.99);
      expect(box.width).withContext(theme).toBeGreaterThan(0);
      setEinkActive(false);
      if (theme === 'brown') expect(css(edge).stroke).withContext('ohne Modus unsichtbar').toBe('none');
      cleanup.pop()!();
    }
  });

  it('d16-rk-eink2-woodpecker-gedankenstrich: die Einleitung beginnt in keiner Sprache und Breite eine Zeile mit dem Strich', async () => {
    const p = document.createElement('p');
    p.style.cssText = 'position: absolute; margin: 0; font-size: 16px';
    document.body.appendChild(p);
    cleanup.push(() => p.remove());
    for (const lang of SUPPORTED_LANGS) {
      let res = await fetch(`/i18n/${lang}.json`);
      if (!res.ok) res = await fetch(`/base/i18n/${lang}.json`);
      const text = ((await res.json()) as { woodpecker?: { intro?: string } }).woodpecker?.intro;
      if (!text) continue;
      const at = text.search(/[\u{2013}\u{2014}-] /u);
      if (at < 1 || !/\s/.test(text[at - 1])) continue;
      p.textContent = text;
      const node = p.firstChild!;
      const top = (i: number) => {
        const r = document.createRange();
        r.setStart(node, i); r.setEnd(node, i + 1);
        return r.getBoundingClientRect().top;
      };
      for (let w = 200; w <= 900; w += 7) {
        p.style.width = `${w}px`;
        if (Math.abs(top(at - 2) - top(at)) > 2) { fail(`${lang} bei ${w} px: Strich am Zeilenanfang`); break; }
      }
    }
    expect(p.textContent).not.toBe('');
  });
});
