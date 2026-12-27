import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { GameReviewComponent } from './game-review.component';
import { PHONE_QUERY, PgnViewerComponent } from './pgn-viewer.component';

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
  it('uses the window: board follows the viewport formula, move list keeps a fixed width beside it', async () => {
    const fixture = await setup({ pgn: '[White "a"]\n[Black "b"]\n\n1. e4 e5 2. Nf3 Nc6 *' });
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const board = el.querySelector('.board-wrap') as HTMLElement;
    const moves = el.querySelector('.moves-section') as HTMLElement;
    if (window.innerWidth > 768) {
      const expected = Math.min(720, Math.max(300, Math.min(window.innerHeight * 0.9 - 224, window.innerWidth - 480)));
      expect(Math.round(board.getBoundingClientRect().width)).toBe(Math.round(expected));
      expect(Math.round(moves.getBoundingClientRect().width)).toBe(320);
      expect(Math.abs(moves.getBoundingClientRect().top - board.getBoundingClientRect().top)).toBeLessThan(2);
    } else {
      const section = el.querySelector('.board-section') as HTMLElement;
      expect(Math.round(board.getBoundingClientRect().width)).toBe(Math.round(section.getBoundingClientRect().width));
      expect(moves.getBoundingClientRect().top).toBeGreaterThanOrEqual(board.getBoundingClientRect().bottom);
    }
  });

  // 26.12.2026: bei 1280 × 900 schnitt das Fenster den Knopf „In welchen Repertoires?“ unten ab.
  it('breit: Zugleiste und Repertoire-Knopf liegen ganz im Fenster', async () => {
    const fixture = await setup({ pgn: '[White "a"]\n[Black "b"]\n\n1. e4 e5 *' });
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    if (window.innerWidth > 768 && window.innerHeight >= 600) {
      const body = el.querySelector('.viewer-body')!.getBoundingClientRect();
      const section = el.querySelector('.board-section')!;
      el.querySelector<HTMLElement>('.pr-slot')!.style.height = '40px';   // der Knopf steht nur für Angemeldete da
      expect(el.querySelector('.pr-slot')!.getBoundingClientRect().bottom).toBeLessThanOrEqual(body.bottom + 1);
      expect(section.scrollHeight).toBeLessThanOrEqual(section.clientHeight + 1);
    }
    el.remove();
  });

  it('d14: Ergebnis im Kopf als „½–½“, offen („*“) gar nicht', async () => {
    const fixture = await setup({ pgn: '[Event "x"]\n[White "a"]\n[Black "b"]\n[Result "1/2-1/2"]\n\n1. e4 e5 1/2-1/2\n\n[Event "y"]\n[White "c"]\n[Black "d"]\n[Result "*"]\n\n1. d4 *' });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.game-info .result')!.textContent).toBe('½–½');
    fixture.componentInstance.service.selectGame(1);
    fixture.detectChanges();
    expect(el.querySelector('.game-info .result')).toBeNull();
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

    expect(fixture.nativeElement.querySelector('.board-section app-game-review .review')).not.toBeNull();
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
      const expected = Math.min(720, Math.max(300, Math.min(window.innerHeight - 520, window.innerWidth - 480)));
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

  function arrowRight(viewer: PgnViewerComponent, target: EventTarget, prevented = false): void {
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
    const step = spyOn(fixture.componentInstance.service, 'goForward');

    arrowRight(fixture.componentInstance, fixture.nativeElement.querySelector('button') ?? fixture.nativeElement);
    arrowRight(fixture.componentInstance, pane);   // Fokus auf dem Dialog-Rahmen
    expect(step).toHaveBeenCalledTimes(2);
    pane.parentElement!.remove();
  });

  it('a menu opened over the viewer, an input or an already handled key does not step the game', async () => {
    const fixture = await setup({ pgn });
    fixture.detectChanges();
    const step = spyOn(fixture.componentInstance.service, 'goForward');

    const menu = overlayPane();
    const item = document.createElement('button');
    menu.appendChild(item);
    arrowRight(fixture.componentInstance, item);
    const input = document.createElement('input');
    document.body.appendChild(input);
    arrowRight(fixture.componentInstance, input);
    arrowRight(fixture.componentInstance, document.body, true);   // geschlossenes mat-select wechselt mit ←/→ die Partie (preventDefault)

    expect(step).not.toHaveBeenCalled();
    menu.parentElement!.remove();
    input.remove();
  });

  // Wunsch 2026-12-26: am Handy bleibt das Brett stehen, darunter der Kommentar zum Zug; die Zugliste und der Rest liegen
  // hinter festen Reitern unten. Die Handy-Ansicht hängt an der Klasse .phone (aus matchMedia), deshalb lässt sie sich
  // hier im breiten Karma-Fenster einschalten.
  describe('am Handy', () => {
    const annotated = '[White "a"]\n[Black "b"]\n\n{Vor der Partie.} 1. e4 {Der Königsbauer.} e5 2. Nf3 Nc6 {Entwickelt.} *';

    async function phone(data: object = { pgn: annotated }) {
      const real = window.matchMedia.bind(window);
      spyOn(window, 'matchMedia').and.callFake((q: string) => q === PHONE_QUERY
        ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList
        : real(q));
      const fixture = await setup(data);
      document.body.appendChild(fixture.nativeElement);
      fixture.detectChanges();
      return fixture;
    }
    const shown = (el: HTMLElement, sel: string) => {
      const n = el.querySelector<HTMLElement>(sel);
      return !!n && getComputedStyle(n).display !== 'none';
    };

    it('zeigt den Kommentar zum Zug auf dem Brett und folgt beim Blättern', async () => {
      const fixture = await phone();
      const el: HTMLElement = fixture.nativeElement;
      const pane = () => [...el.querySelectorAll('.comment-pane > *')].map(n => n.textContent!.replace(/\s+/g, ' ').trim()).join(' | ');

      expect(pane()).toBe('Vor der Partie.');
      fixture.componentInstance.service.goForward();
      fixture.detectChanges();
      expect(pane()).toBe('1. e4 | Der Königsbauer.');
      fixture.componentInstance.service.goForward();
      fixture.detectChanges();
      expect(pane()).toBe('1… e5 | pgnViewer.commentNone');
      fixture.componentInstance.service.goToEnd();
      fixture.detectChanges();
      expect(pane()).toBe('2… Nc6 | Entwickelt.');
      el.remove();
    });

    it('ohne Kommentar vor dem ersten Zug steht der Hinweis, wozu der Bereich da ist', async () => {
      const fixture = await phone({ pgn: '[White "a"]\n[Black "b"]\n\n1. e4 e5 *' });
      expect(fixture.nativeElement.querySelector('.comment-pane').textContent.trim()).toBe('pgnViewer.commentStart');
      fixture.nativeElement.remove();
    });

    it('die Tippzonen zum Blättern liegen nur über dem Brett: die Knopfzeile darüber bleibt antippbar', async () => {
      const fixture = await phone();
      const el: HTMLElement = fixture.nativeElement;
      const flip = el.querySelector<HTMLElement>('[data-testid="board-flip"]')!;
      flip.scrollIntoView({ block: 'center', inline: 'nearest' });   // der Bericht eines roten Specs davor schiebt die Seite aus dem Fenster
      const square = el.querySelector('.cg-square')!.getBoundingClientRect();
      for (const zone of el.querySelectorAll('.board-tap')) {
        const z = zone.getBoundingClientRect();
        expect(Math.abs(z.top - square.top)).toBeLessThan(2);
        expect(Math.abs(z.bottom - square.bottom)).toBeLessThan(2);
      }
      const r = flip.getBoundingClientRect();
      expect(flip.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))).toBeTrue();
      el.remove();
    });

    it('ein neuer Kommentar beginnt oben; „Züge“ öffnet beim Zug auf dem Brett', async () => {
      const long = 'Langer Text. '.repeat(120).trim();
      const fixture = await phone({ pgn: `[White "a"]\n[Black "b"]\n\n{${long}} 1. e4 {${long}} e5 {${long}} 2. Nf3 {Kurz.} Nc6 *` });
      const el: HTMLElement = fixture.nativeElement;
      const pane = el.querySelector('.comment-pane')!;
      fixture.componentInstance.service.goForward();
      fixture.detectChanges();
      pane.scrollTop = 80;
      expect(pane.scrollTop).toBe(80);
      fixture.componentInstance.service.goForward();
      fixture.detectChanges();
      expect(pane.scrollTop).toBe(0);

      fixture.componentInstance.service.goForward();
      fixture.detectChanges();
      el.querySelector<HTMLButtonElement>('.tab-moves')!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      const inView = () => {
        const box = el.querySelector('.moves-section')!.getBoundingClientRect();
        const a = el.querySelector('.move.active')!.getBoundingClientRect();
        return a.top >= box.top - 1 && a.bottom <= box.bottom + 1;
      };
      for (let i = 0; i < 60 && !inView(); i++) await new Promise(r => setTimeout(r, 50));   // die Liste scrollt weich
      expect(inView()).toBeTrue();
      el.remove();
    });

    it('drei Reiter unten: genau ein Bereich ist zu sehen, das Brett bleibt an seiner Stelle', async () => {
      const fixture = await phone();
      const el: HTMLElement = fixture.nativeElement;
      const tabs = [...el.querySelectorAll<HTMLButtonElement>('.tabs .tab')];
      const board = () => el.querySelector('.board-wrap')!.getBoundingClientRect();
      const visible = () => ['.comment-pane', '.moves-section', '.extras'].filter(s => shown(el, s));

      expect(tabs.map(b => b.querySelector('span')!.textContent!.trim())).toEqual(['pgnViewer.tabs.comment', 'pgnViewer.tabs.moves', 'pgnViewer.tabs.more']);
      expect(tabs.map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
      expect(visible()).toEqual(['.comment-pane']);
      const before = board();

      tabs[1].click();
      fixture.detectChanges();
      expect(visible()).toEqual(['.moves-section']);
      expect(tabs[1].getAttribute('aria-pressed')).toBe('true');
      tabs[2].click();
      fixture.detectChanges();
      expect(visible()).toEqual(['.extras']);
      expect(el.querySelector('.extras app-position-repertoires')).not.toBeNull();

      expect(board().top).toBe(before.top);
      expect(board().height).toBe(before.height);
      // Rahmen: Brett, Zugleiste, Bereich und Leiste stehen untereinander im Fenster, nichts ragt heraus.
      const frame = el.querySelector('.viewer-container')!.getBoundingClientRect();
      const bar = el.querySelector('app-bottom-tabs')!.getBoundingClientRect();
      const area = el.querySelector('.extras')!.getBoundingClientRect();
      expect(area.top).toBeGreaterThanOrEqual(el.querySelector('.nav-buttons')!.getBoundingClientRect().bottom - 1);
      expect(area.height).toBeGreaterThanOrEqual(96);
      expect(bar.top).toBeGreaterThanOrEqual(area.bottom - 1);
      expect(bar.bottom).toBeLessThanOrEqual(frame.bottom + 1);
      el.remove();
    });
  });

  it('breit: keine Reiter, kein eigener Kommentarbereich; gedreht wird mit dem Knopf der Brettzeile', async () => {
    const fixture = await setup({ pgn: '[White "a"]\n[Black "b"]\n\n1. e4 {Der Königsbauer.} e5 *' });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    if (window.innerWidth <= 768) return;

    expect(el.querySelector('.tabs')).toBeNull();
    expect(el.querySelector('.comment-pane')).toBeNull();
    expect(el.querySelector('.nav-buttons')!.textContent).not.toContain('swap_vert');
    expect(el.querySelectorAll('.nav-buttons button').length).toBe(4);
    expect(el.querySelector('[data-testid="board-flip"]')).not.toBeNull();
  });
});
