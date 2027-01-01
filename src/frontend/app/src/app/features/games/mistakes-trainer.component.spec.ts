import { ShortcutService } from '../../shared/shortcuts/shortcut.service';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { MistakesTrainerComponent } from './mistakes-trainer.component';
import { MistakesSession, UnlistedMoveJudge } from './mistakes-session';
import { Mistake } from './mistakes.util';
import { AnalysisEngineService } from '../analysis/analysis-engine.service';
import { MISTAKE_LIVE_ENGINE } from './mistake-live-eval.component';
import { fakeLiveEngine } from './mistake-live-eval.component.spec';
import { MOVE_CLASS_COLORS, MoveClass } from './game-review.util';
import { setDarkTheme, textContrast } from '../../testing/contrast';

describe('MistakesTrainerComponent', () => {
  const NACH_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
  const task: Mistake = {
    ply: 2, white: true, cls: 'blunder', fenBefore: NACH_E4_E5, playedSan: 'Qh5', playedUci: 'd1h5',
    bestUci: 'g1f3', bestSan: 'Nf3', acceptUci: ['g1f3'], acceptSan: ['Nf3'], checkUnlisted: false,
    evalBefore: { cp: 30 }, evalAfter: { cp: -250 }, lostPercent: 24.3,
    candidates: [{ uci: 'g1f3', score: { cp: 30 } }, { uci: 'b1c3', score: { cp: -45 } }],
  };

  /** Browser-Engines der Live-Bewertung, die der Trainer angelegt hat (je Anzeige eine). */
  let liveEngines: ReturnType<typeof fakeLiveEngine>['engine'][] = [];

  function setup(t: Mistake = task, dismisser?: (m: Mistake) => void, judge?: UnlistedMoveJudge) {
    liveEngines = [];
    TestBed.configureTestingModule({
      imports: [MistakesTrainerComponent],
      providers: [provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MISTAKE_LIVE_ENGINE, useValue: () => {
          const { engine } = fakeLiveEngine();
          liveEngines.push(engine);
          return engine as unknown as AnalysisEngineService;
        } }],
    });
    const tr = TestBed.inject(TranslateService);
    tr.setTranslation('en', {
      puzzles: { hints: { show: 'Hint', next: 'Next hint', t1Quiet: 'Quiet move.', t2Piece: 'Move your {{piece}}.',
        t3Move: 'Play {{move}}.', pieces: { knight: 'knight' } } },
      games: { mistakes: { analyze: 'Analyse', retryKey: 'Try again (Space bar)', dismiss: "Don't show again", triedEval: 'After {{san}}: {{eval}} (best move: {{best}})',
        triedBound: '{{san}} is not among the {{n}} best moves of the analysis: the weakest of those stands at {{worst}}, the best at {{best}}.',
        triedBoundOne: '{{san}} is not the move of the analysis; its best move stands at {{best}}.',
        triedBrowser: 'Quick check by the browser engine: after {{san}} {{eval}}, after the best move {{best}}.',
        evalViewWhite: 'White view: for White, higher is better.', evalViewBlack: 'White view: for Black, lower is better.',
        evalViewMate: '#3 = White mates in 3.', liveEvalPending: 'Weak analysis in the browser is calculating …' } },
    });
    tr.use('en');
    const fixture = TestBed.createComponent(MistakesTrainerComponent);
    const session = new MistakesSession({ white: [t], black: [] }, 'white', judge, dismisser);
    fixture.componentInstance.session = session;
    fixture.detectChanges();
    return { fixture, session, el: fixture.nativeElement as HTMLElement };
  }

  it('das ✕ steht auf Höhe des Titels, auch wenn die Farbwahl darunter umbricht', () => {
    const { fixture, session, el } = setup();
    Object.defineProperty(session, 'bothSides', { value: true });
    fixture.detectChanges();
    document.body.append(el);
    const mid = (s: string) => { const r = el.querySelector(s)!.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
    for (const width of [300, 374]) {
      el.style.cssText = `display: block; width: ${width}px`;
      expect(mid('.sides')).withContext('umgebrochen').toBeGreaterThan(mid('.title') + 15);
      expect(Math.abs(mid('.close') - mid('.title'))).withContext(width + ' px').toBeLessThanOrEqual(2);
    }
    el.remove();
  });

  it('„Überspringen“ bleibt rechts, auch wenn die Knöpfe umbrechen', () => {
    const { fixture, el } = setup(task, () => undefined);
    el.style.cssText = 'display: block; width: 380px';
    document.body.append(el);
    fixture.detectChanges();
    const row = el.querySelector<HTMLElement>('.actions')!;
    const skip = el.querySelector<HTMLElement>('.forward')!;
    expect(skip.getBoundingClientRect().top).toBeGreaterThan(row.getBoundingClientRect().top + 20);   // umgebrochen
    expect(Math.abs(skip.getBoundingClientRect().right - row.getBoundingClientRect().right)).toBeLessThan(2);
  });

  it('verlorene Gewinnchance mit dem Dezimalzeichen der Sprache', () => {
    const { fixture } = setup();
    expect(fixture.componentInstance.lost(task)).toBe('24.3');
    TestBed.inject(TranslateService).use('de');
    expect(fixture.componentInstance.lost(task)).toBe('24,3');
  });

  describe('Kopf und Farben (d15)', () => {
    /** Beide Farben mit Aufgaben, lange Texte, im Dokument gemessen. */
    function wide(width: string) {
      const s = setup(task, () => undefined);
      s.fixture.componentInstance.session = new MistakesSession({ white: [task], black: [{ ...task, white: false }] }, 'white', undefined, () => undefined);
      s.fixture.componentInstance.title = 'Replay the mistakes of this very long game title';
      s.el.style.width = width;
      document.body.appendChild(s.el);
      s.fixture.detectChanges();
      return s;
    }

    it('Farbwahl und „Nicht mehr zeigen“: volle Deckkraft, mindestens 4,5:1 hell und dunkel, aria-pressed', () => {
      const { el } = wide('600px');
      const other = el.querySelector('.sides button:not(.active)')!;
      expect(other.getAttribute('aria-pressed')).toBe('false');
      expect(el.querySelector('.sides button.active')!.getAttribute('aria-pressed')).toBe('true');
      for (const dark of [false, true]) {
        const was = setDarkTheme(dark);
        try {
          for (const b of [other, el.querySelector('.dismiss')!]) {
            expect(getComputedStyle(b).opacity).toBe('1');
            expect(textContrast(b)).toBeGreaterThanOrEqual(4.5);
          }
        } finally { setDarkTheme(was); }
      }
      el.remove();
    });

    it('das Schild der Zug-Klasse ist in jeder Klasse lesbar: Schwarz oder Weiß ohne Schatten', () => {
      const { fixture, session, el } = setup();
      for (const cls of Object.keys(MOVE_CLASS_COLORS) as MoveClass[]) {
        session.current()!.cls = cls;
        fixture.changeDetectorRef.markForCheck();
        fixture.detectChanges();
        const badge = el.querySelector('.badge')!;
        expect(textContrast(badge)).withContext(cls).toBeGreaterThanOrEqual(4.5);
        expect(getComputedStyle(badge).textShadow).toBe('none');
        if (cls === 'mistake') expect(getComputedStyle(badge).color).toBe('rgb(0, 0, 0)');
        if (cls === 'blunder') expect(getComputedStyle(badge).color).toBe('rgb(255, 255, 255)');
      }
    });

    it('schmal bricht nur der Text um: ✕ und „+“ bleiben neben der ersten Zeile', () => {
      const { el } = wide('300px');
      const box = (sel: string) => el.querySelector(sel)!.getBoundingClientRect();
      expect(box('.close').top).toBeLessThan(box('.title').bottom);
      expect(box('.close').left).toBeGreaterThanOrEqual(box('.top-main').right);
      expect(box('.head .mark').top).toBeLessThan(box('.progress').bottom);
      expect(box('.head .mark').left).toBeGreaterThanOrEqual(box('.head-main').right);
      expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
      el.remove();
    });

    it('ohne Titel steht das ✕ in der Zeile „Fehler 1 von n“ und schließt', () => {
      const { fixture, el } = setup();
      fixture.componentRef.setInput('showTitle', false);
      fixture.detectChanges();
      let closed = 0;
      fixture.componentInstance.closed.subscribe(() => closed++);
      expect(el.querySelector('.title')).toBeNull();
      expect(el.querySelectorAll('.close').length).toBe(1);
      el.querySelector<HTMLButtonElement>('.head .close')!.click();
      expect(closed).toBe(1);
    });
  });

  it('Tipps wie beim Puzzle: Zugart → Figur → Zug, danach kein Knopf mehr', () => {
    const { fixture, el } = setup();
    const hint = () => el.querySelector('button.hint') as HTMLButtonElement | null;
    // d4-rk-tipp-zaehler-beschriftung: die Klammer nennt die Stufe, die der Klick aufdeckt (wie in den Puzzle-Lösern).
    expect(hint()!.textContent).toContain('(1/3)');
    hint()!.click(); fixture.detectChanges();
    expect(hint()!.textContent).toContain('(2/3)');
    hint()!.click(); fixture.detectChanges();
    hint()!.click(); fixture.detectChanges();
    expect(Array.from(el.querySelectorAll('.hint-list li')).map(li => li.textContent!.trim()))
      .toEqual(['Quiet move.', 'Move your knight.', 'Play Nf3.']);
    expect(hint()).toBeNull();
  });

  it('Oberfläche Deutsch: alle Sätze nennen die Züge mit deutschen Figurenbuchstaben (DESIGN 5.14)', () => {
    const { fixture, session, el } = setup({ ...task, acceptUci: ['g1f3', 'b1c3', 'f1c4'], acceptSan: ['Nf3', 'Nc3', 'Bc4'] });
    const tr = TestBed.inject(TranslateService);
    tr.setTranslation('de', {
      puzzles: { hints: { t3Move: 'Spiele {{move}}.' } },
      games: { mistakes: { prompt: 'Gespielt: {{san}}', wrong: 'Nicht {{san}}', right: 'Richtig: {{san}}', shown: 'Besser: {{san}}', alsoGood: 'Auch gut: {{moves}}',
        rightEquivalent: '{{san}} geht auch, am besten {{best}}', cost: '{{san}} kostet {{percent}}', triedEval: 'Nach {{san}}: {{eval}}' } } });
    tr.use('de');
    const line = () => { fixture.detectChanges(); return el.textContent!.replace(/\s+/g, ' '); };
    expect(line()).toContain('Gespielt: Dh5');
    for (let i = 0; i < 3; i++) { el.querySelector<HTMLButtonElement>('button.hint')!.click(); fixture.detectChanges(); }
    expect(line()).toContain('Spiele Sf3.');
    session.onMove({ from: 'd1', to: 'h5', san: 'Qh5', fen: 'nach Qh5' });
    expect(line()).toContain('Nicht Dh5');
    session.showSolution();
    expect(line()).toContain('Besser: Sf3');
    expect(line()).toContain('Auch gut: Sc3, Lc4');
    expect(line()).toContain('Dh5 kostet');
    expect(line()).not.toMatch(/\b[NQB][a-h]\d/);
    expect(session.tried()).toBe('Qh5');   // die Sitzung selbst rechnet weiter englisch
  });

  it('daneben: Bewertung des Fehlversuchs und der Knopf „Analysieren"', () => {
    const { fixture, session, el } = setup();
    let analyzed = 0;
    fixture.componentInstance.analyze.subscribe(() => analyzed++);
    expect(el.querySelector('button.analyze')).toBeNull();      // vor dem Urteil nicht

    session.onMove({ from: 'b1', to: 'c3', san: 'Nc3', fen: 'nach Nc3' });
    fixture.detectChanges();
    expect(el.querySelector('.tried-eval')!.textContent).toContain('After Nc3: -0.45 (best move: +0.30)');
    expect(el.querySelector('.tried-eval .eval-view')!.textContent!.trim()).toBe('White view: for White, higher is better.');
    (el.querySelector('button.analyze') as HTMLButtonElement).click();
    expect(analyzed).toBe(1);

    session.retry(); session.onMove({ from: 'g1', to: 'f3', san: 'Nf3', fen: 'nach Nf3' });
    fixture.detectChanges();
    expect(el.querySelector('button.analyze')).not.toBeNull(); // auch nach einer richtigen Lösung
  });

  // 0.972.1 — gemeldet an Vereinspartie 246: „a5 is not it. After a5: +0.72 (best move: +0.77)" bei Schwarz am Zug.
  describe('Fehlversuch außerhalb der Kandidaten: nie zwei Rechnungen nebeneinander', () => {
    const NACH_E4_NC6_NF3 = 'r1bqkbnr/pppppppp/2n5/8/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
    const partie246: Mistake = {
      ...task, ply: 19, white: false, fenBefore: NACH_E4_NC6_NF3, playedSan: 'b4', playedUci: 'b7b5',
      bestUci: 'a8b8', bestSan: 'Rb8', acceptUci: ['a8b8'], acceptSan: ['Rb8'], checkUnlisted: false,
      evalBefore: { cp: 77 }, evalAfter: { cp: 150 },
      candidates: [
        { uci: 'a8b8', score: { cp: 77 } }, { uci: 'f7f6', score: { cp: 88 } }, { uci: 'h7h5', score: { cp: 96 } },
        { uci: 'e7e6', score: { cp: 101 } }, { uci: 'd7d6', score: { cp: 103 } },
      ],
    };
    function setupBlack(t: Mistake, judge?: UnlistedMoveJudge) {
      const s = setup(t, undefined, judge);
      const session = new MistakesSession({ white: [], black: [t] }, 'black', judge);
      s.fixture.componentInstance.session = session;
      s.fixture.detectChanges();
      return { ...s, session };
    }
    /** Die Zeile ohne die Live-Bewertung (die hat eigene Tests unten). */
    const line = (el: HTMLElement) => {
      const p = el.querySelector('.tried-eval')!.cloneNode(true) as HTMLElement;
      p.querySelector('app-mistake-live-eval')?.remove();
      return p.textContent!.replace(/\s+/g, ' ').trim();
    };

    it('sicher schlechter: Schranke aus der Analyse statt einer Browser-Zahl, mit Lese-Hinweis für Schwarz', () => {
      const judge = jasmine.createSpy('judge');
      const { fixture, session, el } = setupBlack(partie246, judge);
      session.onMove({ from: 'a7', to: 'a5', san: 'a5', fen: 'nach a5' });
      fixture.detectChanges();
      expect(judge).not.toHaveBeenCalled();
      expect(line(el)).toBe('a5 is not among the 5 best moves of the analysis: the weakest of those stands at +1.03, '
        + 'the best at +0.77. White view: for Black, lower is better.');
      expect(line(el)).not.toContain('After a5');
    });

    // 1.000.0 — Wunsch an Vereinspartie 260: „… am besten auch die aktuelle Position im Browser analysieren".
    it('nicht unter den Kandidaten: die Browser-Engine rechnet die Stellung NACH dem Zug, live und benannt', () => {
      const { fixture, session, el } = setupBlack(partie246);
      session.onMove({ from: 'a7', to: 'a5', san: 'a5', fen: 'nach a5' });
      fixture.detectChanges();
      expect(liveEngines.length).toBe(1);
      expect(liveEngines[0].analyzed).toEqual(['nach a5']);
      expect(el.querySelector('.tried-eval app-mistake-live-eval')!.textContent).toContain('Weak analysis in the browser');
    });

    it('Live-Bewertung stoppt beim Wechsel: „Nochmal" und nächste Aufgabe beenden die Engine', () => {
      const { fixture, session } = setupBlack(partie246);
      session.onMove({ from: 'a7', to: 'a5', san: 'a5', fen: 'nach a5' });
      fixture.detectChanges();
      session.retry(); fixture.detectChanges();
      expect(liveEngines[0].destroyed).toBe(1);
      session.onMove({ from: 'h7', to: 'h6', san: 'h6', fen: 'nach h6' });
      fixture.detectChanges();
      expect(liveEngines.length).toBe(2);
      session.next(); fixture.detectChanges();
      expect(liveEngines[1].destroyed).toBe(1);
    });

    it('gelistet oder von der Browser-Engine geprüft: keine Live-Bewertung', async () => {
      const { fixture, session, el } = setupBlack(partie246);
      session.onMove({ from: 'f7', to: 'f6', san: 'f6', fen: 'nach f6' });
      fixture.detectChanges();
      expect(el.querySelector('app-mistake-live-eval')).toBeNull();
      TestBed.resetTestingModule();

      const judge: UnlistedMoveJudge = () => Promise.resolve({ equivalent: false, best: { cp: 62 }, tried: { cp: 95 } });
      const b = setupBlack({ ...partie246, checkUnlisted: true }, judge);
      b.session.onMove({ from: 'a7', to: 'a5', san: 'a5', fen: 'nach a5' });
      await b.fixture.whenStable(); b.fixture.detectChanges();
      expect(b.el.querySelector('app-mistake-live-eval')).toBeNull();
      expect(liveEngines.length).toBe(0);
    });

    it('nur EIN Kandidat: kein „unter den 1 besten"', () => {
      const { fixture, session, el } = setupBlack({ ...partie246, candidates: [{ uci: 'a8b8', score: { cp: 77 } }] });
      session.onMove({ from: 'a7', to: 'a5', san: 'a5', fen: 'nach a5' });
      fixture.detectChanges();
      expect(line(el)).toContain('a5 is not the move of the analysis; its best move stands at +0.77.');
    });

    it('von der Browser-Engine verworfen: zwei Browser-Werte, als solche benannt — nicht der Server-Wert +0.77', async () => {
      const judge: UnlistedMoveJudge = () => Promise.resolve({ equivalent: false, best: { cp: 62 }, tried: { cp: 95 } });
      const { fixture, session, el } = setupBlack({ ...partie246, checkUnlisted: true }, judge);
      session.onMove({ from: 'a7', to: 'a5', san: 'a5', fen: 'nach a5' });
      await fixture.whenStable(); fixture.detectChanges();
      expect(line(el)).toBe('Quick check by the browser engine: after a5 +0.95, after the best move +0.62. '
        + 'White view: for Black, lower is better.');
      expect(line(el)).not.toContain('+0.77');
    });

    it('Matt-Bewertung in der Zeile: der Hinweis erklärt auch „#"', () => {
      const { fixture, session, el } = setupBlack({ ...partie246, candidates: [
        { uci: 'a8b8', score: { cp: 77 } }, { uci: 'f7f6', score: { mate: 3 } },
      ] });
      session.onMove({ from: 'a7', to: 'a5', san: 'a5', fen: 'nach a5' });
      fixture.detectChanges();
      expect(line(el)).toContain('the weakest of those stands at #3, the best at +0.77.');
      expect(line(el)).toContain('#3 = White mates in 3.');
    });
  });

  // 0.969.0
  describe('Leertaste = „Nochmal"', () => {
    const space = (target: EventTarget = document.body, init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(e);
      return e;
    };
    const wrongMove = (session: MistakesSession) => session.onMove({ from: 'b1', to: 'c3', san: 'Nc3', fen: 'nach Nc3' });

    it('nach einem Fehlversuch: zurück zur Aufgabe, die Seite scrollt nicht; der Knopf nennt die Taste im Tooltip', () => {
      const { fixture, session, el } = setup();
      wrongMove(session); fixture.detectChanges();
      expect(session.phase()).toBe('wrong');
      expect([...TestBed.inject(ShortcutService).here()!.now]).withContext('Übersicht der Tasten').toEqual(['advance']);
      expect(el.querySelector('button.retry')).not.toBeNull();
      const e = space();
      expect(e.defaultPrevented).toBeTrue();
      expect(session.phase()).toBe('ask');
      fixture.detectChanges();
      expect(el.querySelector('button.retry')).toBeNull();
    });

    it('nur solange der Knopf dasteht: vor dem Zug und nach der Lösung bleibt die Leertaste frei', () => {
      const { fixture, session } = setup();
      const retry = spyOn(session, 'retry').and.callThrough();
      expect(space().defaultPrevented).toBeFalse();            // Phase ask
      session.showSolution(); fixture.detectChanges();
      expect(space().defaultPrevented).toBeFalse();            // Phase shown — gehört „nächste Aufgabe" der Seite
      expect(retry).not.toHaveBeenCalled();
    });

    it('nicht mit Fokus in Eingabefeld, Textarea, contenteditable, auf Knopf oder Link, nicht mit Strg und nicht als Tastenwiederholung', () => {
      const { fixture, session, el } = setup();
      wrongMove(session); fixture.detectChanges();
      const retry = spyOn(session, 'retry').and.callThrough();
      const host = document.createElement('div');
      host.innerHTML = '<input><textarea></textarea><div contenteditable="true">x</div><a href="#">l</a><button><span class="in">b</span></button>';
      document.body.appendChild(host);
      for (const sel of ['input', 'textarea', '[contenteditable]', 'a', 'button', 'button .in']) {
        expect(space(host.querySelector(sel)!).defaultPrevented).withContext(sel).toBeFalse();
      }
      expect(space(el.querySelector('button.retry')!).defaultPrevented).toBeFalse();   // der Knopf klickt sich selbst
      expect(space(document.body, { ctrlKey: true }).defaultPrevented).toBeFalse();
      expect(space(document.body, { repeat: true }).defaultPrevented).toBeFalse();
      host.remove();
      expect(retry).not.toHaveBeenCalled();
      expect(session.phase()).toBe('wrong');
    });
  });

  // 0.748.0
  it('„Nicht mehr zeigen" nur mit Melder; der Klick meldet die Aufgabe', () => {
    expect(setup().el.querySelector('button.dismiss')).toBeNull();
    TestBed.resetTestingModule();
    const gemeldet: number[] = [];
    const { fixture, el } = setup(task, m => gemeldet.push(m.ply));
    const btn = el.querySelector('button.dismiss') as HTMLButtonElement;
    expect(btn.textContent).toContain("Don't show again");
    btn.click(); fixture.detectChanges();
    expect(gemeldet).toEqual([2]);
  });

  it('Sammlung: nennt die Partie der Aufgabe und verlinkt sie; ohne „Analysieren", wenn abgeschaltet', () => {
    const { fixture, session, el } = setup({ ...task, gameId: 77, gameLabel: 'A – B · 01.10.2026' });
    fixture.componentInstance.analyzable = false;
    const a = el.querySelector('a.game') as HTMLAnchorElement;
    expect(a.textContent).toContain('A – B · 01.10.2026');
    expect(a.getAttribute('href')).toBe('/games/77?ply=2');
    session.showSolution(); fixture.detectChanges();
    expect(el.querySelector('button.analyze')).toBeNull();
  });
});
