import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { GameReviewComponent } from './game-review.component';
import { READING_FRAME, ReadingViewComponent } from '../../shared/reading/reading-view.component';
import { PHONE_QUERY } from '../../shared/layout/wide-media';
import { PgnViewerComponent } from './pgn-viewer.component';
import { inFrame } from '../../testing/phone-frame';

/** Die Auswertung fragt zweimal: schnell ohne Buchzüge (`?book=0`), danach einmal voll (0.664.0) — beide bekommen dieselbe Antwort. */
function flushEvals(http: HttpTestingController, url: string, body: object): void {
  http.expectOne(`${url}?book=0`).flush(body);
  http.match(url).forEach(r => r.flush(body));
}

describe('PgnViewerComponent', () => {
  async function setup(data: object = {}) {
    await TestBed.configureTestingModule({
      imports: [PgnViewerComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => {} } },
        { provide: MAT_DIALOG_DATA, useValue: data },
      ],
    }).compileComponents();
    return TestBed.createComponent(PgnViewerComponent);
  }

  it('creates (template AOT-compiles + DI resolves)', async () => {
    const fixture = await setup();
    expect(fixture.componentInstance).toBeTruthy();
  });

  // Gemeldet 2026-09-23: im Dialog blieb das Brett am PC bei 400 px in einer 900-px-Kiste. Jetzt wächst es mit
  // dem Fenster, die Zugliste hat eine feste Breite daneben. Welche Regeln gelten, entscheidet der Viewport des
  // Karma-Browsers (Media-Query bei 768 px; der Launcher stellt 1400 × 900 ein) — der Spec prüft beide.
  it('uses the window: board follows the viewport formula, move list keeps a room beside it', async () => {
    const fixture = await setup({ pgn: '[White "a"]\n[Black "b"]\n\n1. e4 e5 2. Nf3 Nc6 *' });
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const board = el.querySelector('.board-wrap')!.getBoundingClientRect();
    const side = el.querySelector('.side')!.getBoundingClientRect();
    if (window.innerWidth >= 900) {
      const expected = Math.min(720, Math.max(300, Math.min(window.innerHeight * 0.9 - 240, window.innerWidth - 480)));
      expect(Math.round(board.width)).toBe(Math.round(expected));
      expect(side.width).toBeGreaterThanOrEqual(320);
      expect(side.left).toBeGreaterThan(board.right);
    } else {
      expect(side.top).toBeGreaterThanOrEqual(board.bottom);
    }
  });

  // 26.12.2026: bei 1280 × 900 schnitt das Fenster den Knopf „In welchen Repertoires?“ unten ab.
  it('breit: Zugleiste und Repertoire-Knopf liegen ganz im Fenster', async () => {
    const fixture = await setup({ pgn: '[White "a"]\n[Black "b"]\n\n1. e4 e5 *' });
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    if (window.innerWidth > 768 && window.innerHeight >= 600) {
      const body = el.querySelector('.viewer-body')!;
      el.querySelector<HTMLElement>('.extras')!.style.height = '40px';   // der Knopf steht nur für Angemeldete da
      expect(el.querySelector('.extras')!.getBoundingClientRect().bottom).toBeLessThanOrEqual(body.getBoundingClientRect().bottom + 1);
      expect(body.scrollHeight).toBeLessThanOrEqual(body.clientHeight + 1);
    }
    el.remove();
  });

  it('d14: Ergebnis im Kopf als „½–½“, offen („*“) gar nicht', async () => {
    const fixture = await setup({ pgn: '[Event "x"]\n[White "a"]\n[Black "b"]\n[Result "1/2-1/2"]\n\n1. e4 e5 1/2-1/2\n\n[Event "y"]\n[White "c"]\n[Black "d"]\n[Result "*"]\n\n1. d4 *' });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.game-info .result')!.textContent).toBe('½–½');
    fixture.componentInstance.selectGame(1);
    fixture.detectChanges();
    expect(el.querySelector('.game-info .result')).toBeNull();
  });

  it('d15: Kopf „Weiß – Schwarz“, Datum in der App-Sprache, unbekanntes Datum gar nicht', async () => {
    const head = (name: string, date: string) => `[Event "x"]\n[White "${name}"]\n[Black "b"]\n[Date "${date}"]\n\n1. e4 *`;
    const fixture = await setup({ pgn: [head('a', '2024.01.28'), head('c', '????.??.??')].join('\n\n') });
    TestBed.inject(TranslateService).use('de');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.players')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('a – b');
    expect(el.querySelector('.game-info .date')!.textContent).toBe('28.01.2024');
    fixture.componentInstance.selectGame(1);
    fixture.detectChanges();
    expect(el.querySelector('.game-info .date')).toBeNull();
  });

  it('d16: Kopf englisch mit Monatswort, Turnier und Datum als Punkt-Gruppe; ohne beide keine Gruppe', async () => {
    const fixture = await setup({ pgn: '[Event "x"]\n[White "a"]\n[Black "b"]\n[Date "2024.01.28"]\n\n1. e4 *\n\n[White "c"]\n[Black "d"]\n\n1. d4 *' });
    TestBed.inject(TranslateService).use('en');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const meta = el.querySelector('.game-info .meta')!;
    expect(meta.classList).toContain('rh-dots');
    expect(Array.from(meta.children, c => c.textContent)).toEqual(['x', 'Jan 28, 2024']);
    fixture.componentInstance.selectGame(1);
    fixture.detectChanges();
    expect(el.querySelector('.game-info .meta')).toBeNull();
  });

  it('d16: Tablet hochkant einspaltig — der ganze Inhalt rollt mit Weiterscroll-Schatten, das Brett nutzt die Breite', async () => {
    const fixture = await setup({ pgn: '[White "a"]\n[Black "b"]\n\n1. e4 e5 *' });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    document.body.appendChild(el);
    try {
      const m = inFrame(el, 820, root => {
        const body = root.querySelector<HTMLElement>('.viewer-body')!;
        const cs = body.ownerDocument.defaultView!.getComputedStyle(body);
        const board = cs.getPropertyValue('--board-size');
        const probe = body.ownerDocument.createElement('div');
        probe.style.width = 'var(--board-size)';
        body.appendChild(probe);
        return { attach: cs.backgroundAttachment, overflow: cs.overflowY, board: probe.getBoundingClientRect().width, raw: board };
      }, 1180);
      expect(m.overflow).toBe('auto');
      expect(m.attach).toBe('local, scroll');
      expect(m.board).withContext(m.raw).toBeGreaterThan(560);
    } finally { el.remove(); }
  });

  it('d15: neben dem Brett rollt die Zugliste im Kasten mit Weiterscroll-Schatten, der aktive Zug kommt ins Bild', async () => {
    const shuffle = Array.from({ length: 60 }, (_, i) => `${i + 1}. ${i % 2 ? 'Ng1 Ng8' : 'Nf3 Nf6'}`).join(' ');
    const fixture = await setup({ pgn: `[White "a"]\n[Black "b"]\n\n${shuffle} *` });
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const box = el.querySelector<HTMLElement>('.moves-box')!;
    expect(box.classList).toContain('rh-scroll-hint-y');
    expect(getComputedStyle(box).overflowY).toBe('auto');
    expect(box.scrollHeight).toBeGreaterThan(box.clientHeight);
    expect(box.getBoundingClientRect().bottom).toBeLessThanOrEqual(el.querySelector('.viewer-body')!.getBoundingClientRect().bottom);
    fixture.componentInstance.reading.last();
    fixture.detectChanges();
    await fixture.whenStable();
    for (let i = 0; i < 60 && box.scrollTop === 0; i++) await new Promise(r => setTimeout(r, 50));
    expect(box.scrollTop).toBeGreaterThan(0);
    el.remove();
  });

  // ----- Bewertungskurve + „Partie analysieren" (eigene Partie aus /games, seit 0.512.0) -----

  const pgn = '[White "a"]\n[Black "b"]\n\n1. e4 e5 2. Nf3 Nc6 *';
  const running = {
    status: 'running', analyzed: 1, total: 4, targetDepth: 20,
    plies: [{ ply: 0, cp: 30, depth: 20, bestUci: 'e2e4', playedUci: 'e2e4', playedCp: 30 }], final: null,
  };

  it('without analyzeUrl/evalsUrl: no button, no graph, no requests', async () => {
    const fixture = await setup({ pgn });
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectNone(() => true);
    expect(fixture.nativeElement.querySelector('button.analyze')).toBeNull();
    expect(fixture.nativeElement.querySelector('app-game-review')).toBeNull();
  });

  it('analyzeUrl: the header offers „Analyse game", the click posts there and the graph under the board reloads', async () => {
    const fixture = await setup({ pgn, evalsUrl: '/api/games/4/evals', analyzeUrl: '/api/games/4/analyze' });
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    flushEvals(http, '/api/games/4/evals', { status: 'none', analyzed: 0, total: 0, targetDepth: 0, plies: [], final: null });
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelector('.viewer-header button.analyze') as HTMLButtonElement;
    expect(button).not.toBeNull();
    button.click();
    http.expectOne('/api/view-state/analyze.choice').flush({ mode: 'engine' });   // Vorgabe „mit Engine“ (0.855.0)
    http.expectOne({ method: 'POST', url: '/api/games/4/analyze' }).flush({ analysis: { id: 3 }, reused: false });
    flushEvals(http, '/api/games/4/evals', running);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.board-col app-game-review .review')).not.toBeNull();
    // Läuft die Analyse, ist der Knopf gesperrt (gleiche Regel wie auf /g/).
    expect((fixture.nativeElement.querySelector('button.analyze') as HTMLButtonElement).disabled).toBeTrue();
  });

  it('hands the moves to the review as UCI — the basis for Brilliant, Great and Miss', async () => {
    const fixture = await setup({ pgn, evalsUrl: '/api/games/4/evals' });
    fixture.detectChanges();
    flushEvals(TestBed.inject(HttpTestingController), '/api/games/4/evals', running);
    fixture.detectChanges();
    const review = fixture.debugElement.query(By.directive(GameReviewComponent)).componentInstance as GameReviewComponent;
    expect(review.ucis()).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6']);
  });

  it('without an engine the button is disabled instead of failing on click', async () => {
    const fixture = await setup({ pgn, analyzeUrl: '/api/games/4/analyze' });
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).expectOne('/api/game-analyses/guess/status')
      .flush({ engineAvailable: false, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();
    expect((fixture.nativeElement.querySelector('button.analyze') as HTMLButtonElement).disabled).toBeTrue();
  });

  it('with a graph the board makes room for it, so the column still fits the 90-vh dialog', async () => {
    const fixture = await setup({ pgn, evalsUrl: '/api/games/4/evals' });
    fixture.detectChanges();
    flushEvals(TestBed.inject(HttpTestingController), '/api/games/4/evals', running);
    fixture.detectChanges();

    const body = fixture.nativeElement.querySelector('.viewer-body') as HTMLElement;
    expect(body.classList).toContain('with-review');
    if (window.innerWidth > 768) {
      const board = fixture.nativeElement.querySelector('.board-wrap') as HTMLElement;
      const expected = Math.min(720, Math.max(300, Math.min(window.innerHeight - 560, window.innerWidth - 480)));
      expect(Math.round(board.getBoundingClientRect().width)).toBe(Math.round(expected));
    }
  });

  // ----- Pfeiltasten: der Betrachter ist selbst ein Dialog -----

  /** Ein Overlay-Fenster wie von MatDialog/MatMenu: Container > Fenster. */
  function overlayPane(): HTMLElement {
    const container = document.createElement('div');
    container.className = 'cdk-overlay-container';
    const pane = document.createElement('div');
    pane.className = 'cdk-overlay-pane';
    container.appendChild(pane);
    document.body.appendChild(container);
    return pane;
  }

  const readingView = (f: ComponentFixture<PgnViewerComponent>) =>
    f.debugElement.query(By.directive(ReadingViewComponent)).componentInstance as ReadingViewComponent;

  function arrowRight(viewer: ReadingViewComponent, target: EventTarget, prevented = false): void {
    const e = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true });
    Object.defineProperty(e, 'target', { value: target });
    if (prevented) e.preventDefault();
    viewer.onKeyDown(e);
  }

  it('arrow keys inside its own dialog step through the game', async () => {
    const fixture = await setup({ pgn });
    fixture.detectChanges();
    const pane = overlayPane();
    pane.appendChild(fixture.nativeElement);   // wie im echten Dialog: der Betrachter liegt im Overlay-Fenster
    const step = spyOn(fixture.componentInstance.reading, 'next');
    const view = readingView(fixture);

    arrowRight(view, fixture.nativeElement.querySelector('button') ?? fixture.nativeElement);
    arrowRight(view, pane);   // Fokus auf dem Dialog-Rahmen
    expect(step).toHaveBeenCalledTimes(2);
    pane.parentElement!.remove();
  });

  it('a menu opened over the viewer, an input or an already handled key does not step the game', async () => {
    const fixture = await setup({ pgn });
    fixture.detectChanges();
    const step = spyOn(fixture.componentInstance.reading, 'next');
    const view = readingView(fixture);

    const menu = overlayPane();
    const item = document.createElement('button');
    menu.appendChild(item);
    arrowRight(view, item);
    const input = document.createElement('input');
    document.body.appendChild(input);
    arrowRight(view, input);
    arrowRight(view, document.body, true);   // geschlossenes mat-select wechselt mit ←/→ die Partie (preventDefault)

    expect(step).not.toHaveBeenCalled();
    menu.parentElement!.remove();
    input.remove();
  });

  // Lesen, Varianten und Tippzonen prüft reading-view.spec.ts; hier nur, was am Dialog hängt.
  const annotated = '[White "a"]\n[Black "b"]\n\n1. e4 {Der Königsbauer.} e5 (1... c5 {Schärfer.} 2. Nf3) 2. Nf3 Nc6 *';

  it('eine Variante lässt sich durchspielen; die Kurve bleibt beim Zug, den sie ersetzt', async () => {
    const fixture = await setup({ pgn: annotated, evalsUrl: '/api/games/4/evals' });
    fixture.detectChanges();
    flushEvals(TestBed.inject(HttpTestingController), '/api/games/4/evals', running);
    const { reading } = fixture.componentInstance;
    reading.goTo(0, 1);
    reading.open(reading.move()!.alternatives[0]);
    reading.next();
    fixture.detectChanges();

    expect(reading.move()!.san).toBe('Nf3');
    expect(fixture.nativeElement.querySelector('.comment-box').textContent).toContain('2.');
    const review = fixture.debugElement.query(By.directive(GameReviewComponent)).componentInstance as GameReviewComponent;
    expect(review.currentIndex()).toBe(1);
    review.moveClicked.emit(2);
    expect([reading.lineId(), reading.index()]).toEqual([0, 2]);
  });

  it('am Handy: fester Rahmen im Dialog, drei Reiter, das Brett bleibt stehen', async () => {
    const real = window.matchMedia.bind(window);
    spyOn(window, 'matchMedia').and.callFake((q: string) => q === PHONE_QUERY
      ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList : real(q));
    const fixture = await setup({ pgn: annotated });
    const pane = overlayPane();
    pane.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const tabs = [...el.querySelectorAll<HTMLButtonElement>('.tabs .tab')];
    const visible = () => [...el.querySelectorAll('.side .box')].filter(b => getComputedStyle(b).display !== 'none').map(b => b.classList[1]);
    const top = () => el.querySelector('.board-wrap')!.getBoundingClientRect().top;

    // Der Rahmen gehört dem Dialog: die Seite dahinter behält ihre Fußzeile und ihren Rollstand.
    expect(document.body.classList).not.toContain(READING_FRAME);
    expect(tabs.map(b => b.querySelector('span')!.textContent!.trim())).toEqual(['pgnViewer.tabs.comment', 'pgnViewer.tabs.moves', 'pgnViewer.tabs.more']);
    expect(visible()).toEqual(['comment-box']);
    expect(el.querySelector('.comment-box')!.classList).toContain('rh-scroll-hint-y');
    const before = top();
    tabs[1].click(); fixture.detectChanges();
    expect(visible()).toEqual(['moves-box']);
    tabs[2].click(); fixture.detectChanges();
    expect(visible()).toEqual(['extras']);
    expect(el.querySelector('.extras app-position-repertoires')).not.toBeNull();
    expect(top()).toBe(before);

    const frame = el.querySelector('.viewer-container')!.getBoundingClientRect();
    expect(frame.height).toBe(window.innerHeight);   // d15: randlos, so hoch wie das Fenster
    const area = el.querySelector('.extras')!.getBoundingClientRect();
    const bar = el.querySelector('app-bottom-tabs')!.getBoundingClientRect();
    expect(area.height).toBeGreaterThanOrEqual(90);
    expect(bar.top).toBeGreaterThanOrEqual(area.bottom - 1);
    expect(bar.bottom).toBeLessThanOrEqual(frame.bottom + 1);
    pane.parentElement!.remove();
  });
});
