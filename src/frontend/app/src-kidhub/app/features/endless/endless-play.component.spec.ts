import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { EndlessPlayComponent } from './endless-play.component';
import { KidsApiService, KidsEndlessPuzzle } from '../../core/kids-api.service';
import { KidsEndlessStore } from '../../core/kids-endless.store';
import { WRONG_HOLD_MS } from '../../shared/kids-puzzle.component';

describe('EndlessPlayComponent', () => {
  const KEY = 'rh-kids-endless-v1';
  let api: jasmine.SpyObj<KidsApiService>;
  let nextId: number;

  /** Antwortet je Fenster mit einem Puzzle in dessen Mitte. */
  function answer(windows: { minRating: number; maxRating: number }[]): KidsEndlessPuzzle[] {
    return windows.map(w => ({ id: nextId++, fen: '1R6/8/8/8/6p1/8/r6k/5K2 b - - 3 73', moves: 'g4g3 b8h8', rating: (w.minRating + w.maxRating) / 2 }));
  }

  beforeEach(() => {
    localStorage.removeItem(KEY);
    nextId = 1;
    api = jasmine.createSpyObj<KidsApiService>('KidsApiService', ['endlessBatch']);
    api.endlessBatch.and.callFake((w: { minRating: number; maxRating: number }[]) => of(answer(w)));
    TestBed.configureTestingModule({
      imports: [EndlessPlayComponent],
      providers: [provideRouter([]), provideTranslateService({ fallbackLang: 'en' }), { provide: KidsApiService, useValue: api }],
    });
  });
  afterEach(() => localStorage.removeItem(KEY));

  const create = () => TestBed.createComponent(EndlessPlayComponent).componentInstance;

  it('holt den ersten Block entlang der Grundkurve und beginnt bei 700', () => {
    const c = create();
    const [windows, exclude] = api.endlessBatch.calls.first().args;
    expect(windows.length).toBe(20);
    expect(windows[0]).toEqual({ minRating: 680, maxRating: 720 });
    expect(windows[5]).toEqual({ minRating: 780, maxRating: 820 });
    expect(exclude).toEqual([]);
    expect(c.current()?.rating).toBe(700);
    expect(c.lives()).toBe(3);
  });

  it('hoechstens ein Herz je Aufgabe, die Aufgabe wird trotzdem fertig geloest', () => {
    const c = create();
    c.onMistake();
    c.onMistake();                       // derselbe Fehler zaehlt nicht doppelt
    expect(c.lives()).toBe(2);
    c.onSolved();
    expect(c.solved()).toBe(1);
    c.onNext();
    expect(c.current()?.rating).toBe(720);
  });

  it('der erste Tipp je Aufgabe ist frei, der zweite kostet ein Herz', () => {
    const c = create();
    c.onHint(1);
    expect(c.lives()).toBe(3);
    c.onHint(2);
    expect(c.lives()).toBe(2);
    c.onHint(3);                         // hoechstens ein Herz je Aufgabe
    expect(c.lives()).toBe(2);
    c.onSolved(); c.onNext();
    c.onHint(1);                         // neue Aufgabe: wieder frei
    expect(c.lives()).toBe(2);
  });

  /** Codereview 2026-09-29, UX-061: der zweite Tipp kostete still ein Herz — jetzt steht der Preis vorher am Knopf. */
  it('der Tipp-Knopf sagt vorher, was der naechste Tipp kostet', () => {
    const f = TestBed.createComponent(EndlessPlayComponent);
    f.detectChanges();
    const c = f.componentInstance;
    const shown = () => (f.nativeElement as HTMLElement).querySelector('kid-puzzle button.hint .cost')?.textContent?.trim();

    expect(c.hintCost()).toBe('free');
    expect(shown()).toBe('kids.hintCost.free');
    c.onHint(1);
    f.detectChanges();
    expect(c.hintCost()).withContext('der zweite kostet ein Herz').toBe('heart');
    expect(shown()).toBe('−❤️');
    c.onHint(2);
    expect(c.hintCost()).withContext('Herz dieser Aufgabe schon weg: jeder weitere frei').toBe('free');

    c.onSolved(); c.onNext();
    expect(c.hintCost()).withContext('neue Aufgabe').toBe('free');
    c.onHint(1);
    c.onMistake();                       // Fehlzug kostet das Herz dieser Aufgabe
    expect(c.hintCost()).toBe('free');

    c.onSolved(); c.onNext();
    c.onHint(1);
    c.start();                           // neuer Lauf
    expect(c.hintCost()).toBe('free');
  });

  /** Codereview 2026-09-29, UX-065: der Kopf zeigte die geschafften Aufgaben als „⭐ N" — derselbe Stern wie die
   *  Bewertungssterne der Stufen auf Start und Stufenkarte, in deren Summe der Lauf aber nie eingeht. */
  it('zaehlt die geschafften Aufgaben im Kopf mit eigenem Zeichen, nicht mit dem Bewertungsstern', () => {
    const f = TestBed.createComponent(EndlessPlayComponent);
    f.detectChanges();
    const c = f.componentInstance;
    c.onSolved(); c.onNext();
    f.detectChanges();
    const head = (f.nativeElement as HTMLElement).querySelector('header.head')!;
    const score = head.querySelector<HTMLElement>('.score')!;
    expect(score.getAttribute('aria-label')).withContext('Einzahl').toBe('kids.endless.resultOne');
    c.onSolved(); c.onNext();
    f.detectChanges();

    expect(score.textContent!.trim()).toBe('✓ 2');
    expect(score.classList).toContain('kid-counter');                // UI-Sweep 2026-10-11 (r2-k-counter): gemeinsame Pille
    expect(head.textContent).not.toContain('⭐');
    expect(score.getAttribute('aria-label')).toBe('kids.endless.result');
  });

  /** UI-Sweep 2026-10-12 (z3-k-endless-stand-ecke): am PC standen Herzen und Zähler ≈ 900 px vom Titel in der Ecke. */
  for (const [w, h, where] of [[1366, 768, 'run'], [390, 844, 'head']] as const) {
    it(`Herzen und Zähler bei ${w} px ${where === 'run' ? 'über der Aufgabe' : 'im Kopf'} — nur einmal sichtbar`, async () => {
      const frame = window.frameElement as HTMLElement | null;
      if (!frame) pending('Karma läuft nicht im iframe — der Viewport lässt sich nicht verstellen');
      const prev = [frame!.style.width, frame!.style.height];
      frame!.style.width = `${w}px`;
      frame!.style.height = `${h}px`;
      await new Promise<void>(r => requestAnimationFrame(() => r()));
      try {
        const f = TestBed.createComponent(EndlessPlayComponent);
        f.detectChanges();
        const el = f.nativeElement as HTMLElement;
        const shown = (sel: string) => Array.from(el.querySelectorAll<HTMLElement>(sel)).filter(e => e.getClientRects().length > 0);
        expect(shown('.hearts').length).withContext('Herzen einmal').toBe(1);
        expect(shown('.score').length).withContext('Zähler einmal').toBe(1);
        const box = where === 'run' ? '.side-text .run' : 'header.head';
        expect(shown(`${box} .hearts`).length).toBe(1);
        expect(shown(`${box} .score`)[0].textContent!.trim()).toBe('✓ 0');
      } finally {
        [frame!.style.width, frame!.style.height] = prev;
      }
    });
  }

  it('drei Herzen weg: nach der Pause vorbei, Lauf mit erstem Fehler und bestem sauberen Rating gemerkt', fakeAsync(() => {
    const c = create();
    c.onSolved(); c.onNext();            // 700 sauber
    c.onSolved(); c.onNext();            // 720 sauber
    c.onMistake(); c.onSolved(); c.onNext();   // 740 mit Fehler
    c.onMistake(); c.onSolved(); c.onNext();   // 760
    c.onMistake();                             // 780: letztes Herz
    expect(c.over()).toBeFalse();
    tick(WRONG_HOLD_MS);
    expect(c.over()).toBeTrue();
    expect(c.solved()).toBe(4);
    const run = TestBed.inject(KidsEndlessStore).runs()[0];
    expect(run).toEqual(jasmine.objectContaining({ solved: 4, maxRating: 720, firstMistakeRating: 740 }));
    expect(c.newBest()).toBeTrue();
  }));

  it('laedt rechtzeitig nach — ab der naechsten Stelle der Kurve, ohne schon Gespieltes', () => {
    const c = create();
    for (let i = 0; i < 15; i++) { c.onSolved(); c.onNext(); }
    expect(api.endlessBatch.calls.count()).toBe(2);
    const [windows, exclude] = api.endlessBatch.calls.mostRecent().args;
    expect(windows[0]).toEqual({ minRating: 1080, maxRating: 1120 });   // Puzzle 20
    expect(exclude.length).toBe(20);
    expect(c.current()?.rating).toBe(1000);
  });

  it('der naechste Lauf ist nach einem guten steiler', fakeAsync(() => {
    TestBed.inject(KidsEndlessStore).record({ at: 1, solved: 30, maxRating: 1600, firstMistakeRating: 1100 });
    create();
    const [windows] = api.endlessBatch.calls.mostRecent().args;
    expect(windows[5]).toEqual({ minRating: 880, maxRating: 920 });    // 900 statt 800
  }));

  it('vorbei: Leertaste startet neu', fakeAsync(() => {
    const c = create();
    c.onMistake(); c.onSolved(); c.onNext();
    c.onMistake(); c.onSolved(); c.onNext();
    c.onMistake();
    tick(WRONG_HOLD_MS);
    const calls = api.endlessBatch.calls.count();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    expect(c.over()).toBeFalse();
    expect(c.lives()).toBe(3);
    expect(api.endlessBatch.calls.count()).toBe(calls + 1);
  }));

  it('schon der erste Block leer: Fehlermeldung statt Spielende', () => {
    api.endlessBatch.and.returnValue(of([]));
    const c = create();
    expect(c.over()).toBeFalse();
    expect(c.failed()).toBeTrue();
  });

  it('Fehlerkachel: „Nochmal" startet einen neuen Lauf', () => {
    let first = true;
    api.endlessBatch.and.callFake((w: { minRating: number; maxRating: number }[]) => {
      const res = first ? [] : answer(w);
      first = false;
      return of(res);
    });
    const f = TestBed.createComponent(EndlessPlayComponent);
    f.detectChanges();
    const again = (f.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('kid-error button.again');
    expect(again).withContext('Knopf „Nochmal"').not.toBeNull();

    again!.click();
    f.detectChanges();

    expect(api.endlessBatch.calls.count()).toBeGreaterThan(1);
    expect(f.componentInstance.failed()).toBeFalse();
    expect(f.componentInstance.current()?.rating).toBe(700);
  });

  it('Netz weg mitten im Lauf: „Nochmal" holt nur nach und behält den Lauf (G3-011)', () => {
    let online = true;
    api.endlessBatch.and.callFake((w: { minRating: number; maxRating: number }[]) =>
      online ? of(answer(w)) : throwError(() => new Error('offline')));
    const f = TestBed.createComponent(EndlessPlayComponent);
    f.detectChanges();
    const c = f.componentInstance;
    online = false;                                   // ab jetzt scheitert jedes Nachladen
    for (let i = 0; i < 20; i++) { c.onSolved(); c.onNext(); }
    f.detectChanges();
    expect(c.solved()).toBe(20);
    expect(c.failed()).withContext('Schlange leer, Nachladen gescheitert').toBeTrue();

    online = true;
    (f.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('kid-error button.again')!.click();
    f.detectChanges();

    expect(c.failed()).toBeFalse();
    expect(c.solved()).withContext('der Lauf bleibt').toBe(20);
    expect(c.lives()).toBe(3);
    expect(c.current()).not.toBeNull();
  });

  it('spaeter keine Aufgaben mehr: der Lauf endet als geschafft', () => {
    let first = true;
    api.endlessBatch.and.callFake((w: { minRating: number; maxRating: number }[]) => {
      const res = first ? answer(w).slice(0, 2) : [];
      first = false;
      return of(res);
    });
    const c = create();
    c.onSolved(); c.onNext();
    c.onSolved(); c.onNext();
    expect(c.over()).toBeTrue();
    expect(c.solved()).toBe(2);
  });
});
