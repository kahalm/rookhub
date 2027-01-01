import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { TranslationObject, provideTranslateService } from '@ngx-translate/core';
import { Chess } from 'chess.js';
import { Subject, of } from 'rxjs';
import { inFrame } from '../../testing/phone-frame';
import { applyTranslations, loadTranslations } from '../../testing/real-translations';
import { MaiaEngineService } from '../analysis/maia/maia-engine.service';
import { TablebaseService } from '../analysis/tablebase.service';
import { PuzzleBoardComponent } from '../puzzles/puzzle-board.component';
import { DuelStart } from './endgame-duel';
import { DUEL_DELAY_MS, EndgameDuelComponent } from './endgame-duel.component';
import { TableOracle } from './endgame-oracle';
import { QUEEN_ROOK_PHILIDOR } from './endgame-duels';
import { queenRookTables } from './endgame-queen-rook';
import { EndgameTablesService } from './endgame-tables.service';
import { SYNC_DELAY_MS } from './endgame-sync.service';
import { EndgamesComponent } from './endgames.component';

const KEY = 'rookhub_endgames_0';

describe('Endspieltrainer: Figuren auf beiden Seiten, Seite', () => {
  let de: TranslationObject;
  const tables = queenRookTables();
  let lookup: jasmine.Spy;
  let maia: { status: WritableSignal<string>; chooseMove: jasmine.Spy; prepare: jasmine.Spy; download: jasmine.Spy } & Record<string, unknown>;

  beforeAll(async () => { de = await loadTranslations('de'); });
  beforeEach(() => {
    localStorage.removeItem(KEY);
    lookup = jasmine.createSpy('lookup').and.returnValue(of({ status: 'unavailable', category: null, moves: [] }));
    maia = {
      status: signal('missing'), progress: signal(0), error: signal(null), canStore: signal(true), release: () => undefined,
      prepare: jasmine.createSpy('prepare').and.resolveTo(false), download: jasmine.createSpy('download').and.resolveTo(true),
      chooseMove: jasmine.createSpy('chooseMove').and.resolveTo('d1d2'),
    };
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ fallbackLang: 'en' }),
        provideRouter([{ path: 'endgames', component: EndgamesComponent }, { path: 'endgames/duel/:duel', component: EndgameDuelComponent }]),
        { provide: EndgameTablesService, useValue: { loadQueenRook: () => Promise.resolve(tables) } },
        { provide: MaiaEngineService, useValue: maia },
        { provide: TablebaseService, useValue: { lookup, forget: () => undefined } }],
    });
    applyTranslations('de', de);
  });
  afterEach(() => localStorage.removeItem(KEY));

  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  async function open(url: string) {
    const h = await RouterTestingHarness.create();
    const cmp = await h.navigateByUrl(url, EndgameDuelComponent);
    const settle = async () => { await h.fixture.whenStable(); await new Promise(r => setTimeout(r)); h.detectChanges(); };
    await settle();
    return { cmp, f: h.fixture as ComponentFixture<unknown>, el: h.routeNativeElement!, settle };
  }
  const begin = (cmp: EndgameDuelComponent, s: DuelStart) => (cmp as unknown as { begin(s: DuelStart): void }).begin(s);
  const move = (f: ComponentFixture<unknown>, orig: string, dest: string) => {
    f.debugElement.query(By.directive(PuzzleBoardComponent)).componentInstance.moveMade.emit({ orig, dest });
    f.detectChanges();
  };

  /** Gestellte Uhr nur für die Wartezeiten der Seite selbst; fremde Timer laufen echt weiter. `next()` löst die älteste aus und nennt ihre Dauer. */
  function handClock() {
    const set = window.setTimeout, clear = window.clearTimeout;
    const waiting = new Map<number, { fn: () => void; ms: number }>();
    let id = -1;
    spyOn(window, 'setTimeout').and.callFake(((fn: () => void, ms = 0, ...rest: unknown[]) => {
      if (![DUEL_DELAY_MS, 15_000, 60_000].includes(ms)) return set.call(window, fn, ms, ...rest);
      waiting.set(--id, { fn, ms });
      return id;
    }) as unknown as typeof window.setTimeout);
    spyOn(window, 'clearTimeout').and.callFake((n => { if (!waiting.delete(n as number)) clear.call(window, n as number); }) as typeof window.clearTimeout);
    return {
      get count() { return waiting.size; },
      next(): number | undefined { const [first] = waiting; if (!first) return undefined; waiting.delete(first[0]); first[1].fn(); return first[1].ms; },
    };
  }
  const finish = (cmp: EndgameDuelComponent) => (cmp as unknown as { finish(): void }).finish();
  const themes = () => Object.values(JSON.parse(localStorage.getItem(KEY)!).themes ?? {});
  const answer = (category: string, ...moves: [uci: string, san: string, category: string][]) =>
    ({ status: 'ok', category, dtm: category === 'draw' ? 0 : 20, moves: moves.map(([uci, san, c]) => ({ uci, san, category: c, dtm: c === 'draw' ? 0 : 20 })) });

  it('Seite und Startstellung wählen; Schwarz sieht das Brett von seiner Seite, die Wahl bleibt gemerkt', async () => {
    const { cmp, el, settle } = await open('/endgames/duel/queen-rook');
    expect(Array.from(el.querySelectorAll('.sides mat-button-toggle')).map(text)).toEqual(['Dame', 'Turm']);
    expect(Array.from(el.querySelectorAll('.kinds mat-button-toggle')).map(text)).toEqual(['Philidor', 'Dritte Reihe', 'Zufällig', 'Schwer', 'Kritisch']);
    expect(text(el.querySelector('.turn'))).toBe('Du bist am Zug: Diese Stellung ist gewonnen.');
    (el.querySelectorAll('.sides button')[1] as HTMLButtonElement).click(); await settle();
    expect(cmp.start()!.user).toBe('b');
    expect(el.querySelector('.orientation-black')).not.toBeNull();
    expect(text(el.querySelector('.turn'))).toContain('Halte so lange durch');
    expect(JSON.parse(localStorage.getItem(KEY)!).stages['queen-rook:side']).toBe('weak');
  });

  /** Bis der Nutzer wieder dran oder die Partie aus ist: ein fremder Timer gleicher Dauer darf den Zug des Bots nicht verdrängen. */
  async function botTurn(cmp: EndgameDuelComponent, clock: { next(): number | undefined }, settle: () => Promise<void>): Promise<void> {
    for (let i = 0; i < 50; i++) {
      clock.next(); await settle();
      if (cmp.view()!.end || (cmp.view()!.ready && cmp.view()!.userToMove)) return;
    }
    throw new Error('Der Bot hat nicht gezogen');
  }

  it('verschenkter Gewinn: sofort gemeldet, der Bot wartet, „Noch einmal versuchen“ stellt die Stellung wieder her', async () => {
    const { cmp, f, el, settle } = await open('/endgames/duel/queen-rook');
    const fen = `${QUEEN_ROOK_PHILIDOR} w - - 0 1`;
    begin(cmp, { fen, user: 'w' }); await settle();
    const bad = (await new TableOracle(tables).judge(fen)).moves.find(m => m.outcome < 1)!;
    move(f, bad.from, bad.to);
    expect(text(el.querySelector('.status h2'))).toContain('verschenkt den Gewinn');
    expect(el.querySelector('.on')).not.toBeNull();
    expect(cmp.view()!.userToMove).toBeFalse();
    (el.querySelector('.back') as HTMLButtonElement).click(); await settle();
    expect(cmp.view()!.fen).toBe(fen);
    expect(cmp.view()!.ready).toBeTrue();
    const good = (await new TableOracle(tables).judge(fen)).moves.filter(m => m.outcome === 1).sort((a, b) => a.mate! - b.mate!)[0];
    move(f, good.from, good.to);
    await new Promise(r => setTimeout(r, DUEL_DELAY_MS + 50)); await settle();
    expect(cmp.view()!.sans[0].black).toBeTruthy();
  });

  it('Turm geschlagen: gewonnen, mit Zügen bis zum Matt und Eintrag im Fortschritt', async () => {
    const { cmp, f, el, settle } = await open('/endgames/duel/queen-rook');
    begin(cmp, { fen: '7k/8/8/3r4/8/8/3Q4/3K4 w - - 0 1', user: 'w' }); await settle();
    move(f, 'd2', 'd5'); await settle();
    expect(text(el.querySelector('.status h2 span'))).toBe('Gewonnen!');
    const [mine, par] = Array.from(el.querySelectorAll('.numbers dd')).map(d => Number(text(d)));
    expect(mine).toBe(par);
    expect(Object.values(JSON.parse(localStorage.getItem(KEY)!).themes)).toEqual([{ solved: 1, best: 0 }]);
  });

  it('Endspiel-Datenbank ausgefallen: Hinweis mit Wiederholen, danach geht es weiter', async () => {
    const { cmp, el, settle } = await open('/endgames/duel/rook-bishop');
    expect(cmp.waiting()).toBe('down');
    expect(text(el.querySelector('.warn'))).toContain('Endspiel-Datenbank antwortet nicht');
    const [from, to] = ['a1', 'a2'];
    lookup.and.returnValue(of({ status: 'ok', category: 'win', dtm: 41, moves: [{ uci: from + to, san: 'Ra2', category: 'win', dtm: -40 }] }));
    (el.querySelector('.retry') as HTMLButtonElement).click(); await settle();
    expect(cmp.waiting()).toBeNull();
    expect(cmp.view()!.ready).toBeTrue();
  });

  it('Turm und Springer: Stärke wählbar und gemerkt; bei nur einer Art keine Auswahl der Startstellung', async () => {
    const { cmp, el, settle } = await open('/endgames/duel/rook-knight');
    expect(cmp.start()!.goal).toBe('try');
    expect(el.querySelector('.kinds')).toBeNull();
    expect(Array.from(el.querySelectorAll('.strength mat-button-toggle')).map(text)).toEqual(['Leicht', 'Mittel', 'Stark']);
    expect(cmp.strength()).toBe('medium');
    (el.querySelectorAll('.strength button')[2] as HTMLButtonElement).click(); await settle();
    expect(JSON.parse(localStorage.getItem(KEY)!).stages.strength).toBe('strong');
    clearTimeout((cmp as unknown as { timer: number }).timer);
  });

  it('trickreicher Bot: Schalter nur, wo der Bot nicht gewonnen steht; menschlicher Gegner fragt vor dem Laden', async () => {
    const { el, settle } = await open('/endgames/duel/queen-rook');
    (el.querySelector('.tricky button') as HTMLButtonElement).click(); await settle();
    expect(JSON.parse(localStorage.getItem(KEY)!).stages.tricky).toBe('on');
    (el.querySelectorAll('.sides button')[1] as HTMLButtonElement).click(); await settle();
    expect(el.querySelector('.tricky')).toBeNull();
    expect(el.querySelector('.human')).toBeNull();
  });

  it('der Hinweis zum trickreichen Bot nennt die Bedingung, unter der das beste Ergebnis nicht zählt', async () => {
    const condition = { de: 'Wehrt er sich dafür kürzer', en: 'If it gives up a longer defence', hr: 'Ako se zbog toga brani kraće', hu: 'Ha emiatt rövidebb ideig' };
    for (const [lang, words] of Object.entries(condition)) {
      expect(((await loadTranslations(lang))['endgames'] as Record<string, string>)['trickyHint']).withContext(lang).toContain(words);
    }
  });

  it('Maia: Schalter bei „Trotzdem gewinnen“, Modell erst auf Knopfdruck; ihr Zug kommt aufs Brett, ihr Fehler zählt als Chance', async () => {
    const move = (uci: string, san: string, category: string) => ({ uci, san, category, dtm: category === 'draw' ? 0 : 30 });
    const answers: Record<string, unknown> = {
      b: { status: 'ok', category: 'draw', dtm: 0, moves: [move('d1d2', 'Rd2', 'loss'), move('e8d8', 'Kd8', 'draw')] },
      w: { status: 'ok', category: 'win', dtm: 29, moves: [move('a7b7', 'Rb7', 'win')] },
    };
    const { cmp, el, settle } = await open('/endgames/duel/rook-knight');
    lookup.and.callFake((fen: string) => of(answers[fen.split(' ')[1]]));
    (el.querySelector('.human button') as HTMLButtonElement).click(); await settle();
    expect(maia.prepare).toHaveBeenCalled();
    expect(maia.download).not.toHaveBeenCalled();
    expect(text(el)).toContain('46 MB');
    (el.querySelector('.maia-download') as HTMLButtonElement).click();
    expect(maia.download).toHaveBeenCalled();
    maia.status.set('ready');
    begin(cmp, { fen: '4k3/R7/8/3K4/3B4/8/8/3r4 b - - 0 1', user: 'w', goal: 'try' }); await settle();
    expect(maia.chooseMove).toHaveBeenCalledWith(jasmine.any(String), 1600);
    expect(cmp.view()!.sans[0].black).toBe('Rd2');
    expect(cmp.view()!.chances.length).toBe(1);
  });

  it('fragt nach einem Ausfall fünfmal von selbst nach, sagt danach, dass es nicht mehr von selbst geht; „Neue Stellung“ zählt neu', async () => {
    const clock = handClock();
    const { cmp, el, settle } = await open('/endgames/duel/rook-bishop');
    const warn = () => text(el.querySelector('.warn'));
    for (let i = 0; i < 5; i++) {
      expect(warn()).withContext(`${i}`).toContain('geht die Übung weiter');
      expect(clock.next()).toBe(15_000); await settle();
    }
    expect(cmp.waiting()).toBe('given-up');
    expect(warn()).toContain('Von selbst fragt die Seite nicht mehr nach');
    expect(clock.count).toBe(0);
    expect(el.querySelector('.retry')).not.toBeNull();
    (el.querySelector('.new') as HTMLButtonElement).click(); await settle();
    expect(cmp.waiting()).toBe('down');
    lookup.and.returnValue(of(answer('win', ['a1a2', 'Ra2', 'win'])));
    clock.next(); await settle();
    expect([cmp.waiting(), cmp.view()!.ready]).toEqual([null, true]);
  });

  it('gebremst: eigener Text, nächste Frage erst nach einer Minute', async () => {
    const clock = handClock();
    lookup.and.returnValue(of({ status: 'rateLimited', category: null, moves: [] }));
    const { el } = await open('/endgames/duel/rook-bishop');
    expect(text(el.querySelector('.warn'))).toContain('ausgelastet');
    expect(clock.next()).toBe(60_000);
  });

  it('Zurücknehmen, während der trickreiche Bot rechnet, meldet keinen Ausfall', async () => {
    const clock = handClock();
    // Der Bot steht verloren und hat zwei Kandidaten; beim zweiten steht auf dem Brett schon wieder die alte Stellung.
    const start = '4k3/R7/8/3K4/3B4/8/8/3r4 w - - 0 1';
    const first = new Subject<unknown>();
    const { cmp, f, el, settle } = await open('/endgames/duel/rook-bishop');
    lookup.and.callFake((fen: string) => fen.startsWith('4k3/R7/8/3K4') ? of(answer('win', ['d5c6', 'Kc6', 'loss'], ['d5d6', 'Kd6', 'win']))
      : fen.includes(' b ') ? of(answer('loss', ['d1h1', 'Rh1', 'loss'], ['d1c1', 'Rc1', 'loss'])) : first);
    cmp.setTricky(true);
    begin(cmp, { fen: start, user: 'w' }); await settle();
    move(f, 'd5', 'd6'); clock.next(); await settle();
    expect(cmp.view()!.ready).withContext('der Bot rechnet noch').toBeFalse();
    (el.querySelector('.back') as HTMLButtonElement).click(); await settle();
    first.next(answer('win', ['d6c6', 'Kc6', 'win'], ['d6e6', 'Ke6', 'draw'])); first.complete(); await settle();
    expect(cmp.waiting()).toBeNull();
    expect(cmp.view()!.fen).toBe(start);
    expect(cmp.view()!.ready).toBeTrue();
    expect(clock.count).toBe(0);
  });

  it('der gemerkte Schalter nimmt dem Turm weder Ergebnis noch Bestwert, und Umschalten nach dem Ende ändert nichts; gewertet wird einmal', async () => {
    localStorage.setItem(KEY, JSON.stringify({ stages: { tricky: 'on', 'queen-rook:side': 'weak' } }));
    const { cmp, f, el, settle } = await open('/endgames/duel/queen-rook');
    expect(cmp.tricky()).toBeTrue();
    begin(cmp, { fen: `${QUEEN_ROOK_PHILIDOR} b - - 0 1`, user: 'b' }); await settle();
    const clock = handClock();
    for (let i = 0; i < 12 && !cmp.view()!.end; i++) {
      const [from, to] = [...cmp.view()!.dests].map(([o, d]) => [o, d[0]])[0];
      move(f, from, to);
      await botTurn(cmp, clock, settle);
    }
    expect(cmp.view()!.end?.result).toBe('lost');
    expect(cmp.view()!.goal).toBe('resist');
    expect(el.querySelectorAll('.numbers dd').length).toBe(2);
    cmp.setTricky(false); await settle();
    cmp.setTricky(true); await settle();
    expect(el.querySelectorAll('.numbers dd').length).toBe(2);
    finish(cmp);
    expect(themes()).toEqual([{ solved: 1, best: jasmine.any(Number) }]);
  }, 20_000); // ganze Partie: unter Last länger als die üblichen 5 s

  it('fiel ein trickreicher Zug, zählt die Partie als gelöst, aber ohne Bestwert, auch wenn der Schalter am Ende aus ist', async () => {
    const { cmp, f, el, settle } = await open('/endgames/duel/queen-rook');
    const clock = handClock();
    cmp.setTricky(true);
    begin(cmp, { fen: `${QUEEN_ROOK_PHILIDOR} w - - 0 1`, user: 'w' }); await settle();
    const oracle = new TableOracle(tables);
    for (let i = 0; i < 30 && !cmp.view()!.end; i++) {
      const best = oracle.now(cmp.view()!.fen).moves.filter(m => m.outcome === 1).sort((a, b) => a.mate! - b.mate!)[0];
      move(f, best.from, best.to);
      await botTurn(cmp, clock, settle);
    }
    expect(cmp.view()!.end?.result).toBe('won');
    expect(cmp.view()!.tricked).toBeTrue();
    cmp.setTricky(false); await settle();
    expect(el.querySelector('.numbers')).toBeNull();
    expect(themes()).toEqual([{ solved: 1, best: null }]);
  }, 20_000);

  it('nach „Weiterspielen“ steht das Ziel der neuen Lage da', async () => {
    const { cmp, f, el, settle } = await open('/endgames/duel/queen-rook');
    const fen = `${QUEEN_ROOK_PHILIDOR} w - - 0 1`;
    begin(cmp, { fen, user: 'w' }); await settle();
    const oracle = new TableOracle(tables), board = new Chess(fen);
    // Ohne Schlagzug des Bots, sonst wäre die Übung mit ihm zu Ende.
    const bad = oracle.now(fen).moves.find(m => { board.move(m.san); const quiet = m.outcome === 0 && !board.moves().some(x => x.includes('x')); board.undo(); return quiet; })!;
    move(f, bad.from, bad.to);
    (el.querySelector('.on') as HTMLButtonElement).click(); await settle();
    expect(text(el.querySelector('.turn'))).toBe('Du bist am Zug: Halte das Remis.');
  });

  it('schwarze Züge stehen als „1… Kd8“ in Liste, Meldung und Schluss', async () => {
    lookup.and.returnValue(of(answer('draw', ['e8d8', 'Kd8', 'loss'], ['e8f8', 'Kf8', 'draw'])));
    const { cmp, f, el, settle } = await open('/endgames/duel/rook-bishop');
    cmp.setSide('weak');
    begin(cmp, { fen: '4k3/R7/8/3K4/3B4/8/8/3r4 b - - 0 1', user: 'b' }); await settle();
    move(f, 'e8', 'd8');
    expect(text(el.querySelector('.status h2 span'))).toBe('1… Kd8 verschenkt das Remis.');
    expect(text(el.querySelector('.moves .pair'))).toBe('1… Kd8');
  });

  it('passt das Matt nicht mehr in die 50-Züge-Regel, behauptet die Meldung keine Tatsache; danach steht der Hinweis bei der Aufgabe', async () => {
    const { cmp, f, el, settle } = await open('/endgames/duel/queen-rook');
    cmp.setSide('weak');
    begin(cmp, { fen: '3r4/8/8/8/5KQ1/8/8/4k3 b - - 90 46', user: 'b' }); await settle();
    move(f, 'd8', 'd3');
    expect(text(el.querySelector('.status h2 span'))).toBe('46… Td3 gibt das theoretische Remis auf.');
    expect(text(el.querySelector('.status p'))).toContain('länger, als die 50-Züge-Regel noch zulässt');
    (el.querySelector('.on') as HTMLButtonElement).click(); await settle();
    expect(text(el.querySelector('.late'))).toContain('Fällt vorher keine Figur, wird es remis.');
  });

  it('trickreicher Bot: die Stärke ist gesperrt und sagt warum', async () => {
    const { cmp, el, settle } = await open('/endgames/duel/rook-bishop');
    cmp.setSide('weak'); await settle();
    const disabled = () => Array.from(el.querySelectorAll<HTMLButtonElement>('.strength button')).map(b => b.disabled);
    expect(disabled()).toEqual([false, false, false]);
    cmp.setTricky(true); await settle();
    expect(disabled()).toEqual([true, true, true]);
    expect(text(el.querySelector('.no-strength'))).toBe('Der trickreiche Bot hat keine Stufen.');
    cmp.setSide('strong'); cmp.setKind('anyway'); await settle();   // dort gibt es keine Tricks
    expect(disabled()).toEqual([false, false, false]);
    clearTimeout((cmp as unknown as { timer: number }).timer);
  });

  /** Danach steht „… verschenkt den Gewinn“ da. */
  async function blunder(cmp: EndgameDuelComponent, f: ComponentFixture<unknown>, settle: () => Promise<void>) {
    const fen = `${QUEEN_ROOK_PHILIDOR} w - - 0 1`;
    begin(cmp, { fen, user: 'w' }); await settle();
    const bad = new TableOracle(tables).now(fen).moves.find(m => m.outcome < 1)!;
    move(f, bad.from, bad.to);
  }

  it('verschwindet der gedrückte Knopf, geht der Fokus auf die Lage, nicht auf die Zug-Eingabe, und die Seite rollt nicht', async () => {
    const { cmp, f, el, settle } = await open('/endgames/duel/queen-rook');
    document.body.appendChild(f.nativeElement);
    const focus = spyOn(HTMLElement.prototype, 'focus').and.callThrough();
    const step = spyOn(cmp as unknown as { step(): Promise<void> }, 'step').and.callThrough();
    const press = async (button: string) => {
      const b = el.querySelector(button) as HTMLButtonElement;
      step.and.resolveTo();   // die Antwort steht noch aus, sonst führte erst sie den Fokus nach
      b.focus(); focus.calls.reset(); b.click(); await settle();
      step.and.callThrough();
      expect(b.isConnected).withContext(button).toBeFalse();
      expect(document.activeElement).withContext(button).toBe(el.querySelector('.status'));
      expect(focus.calls.allArgs()).withContext(button).toEqual([[{ preventScroll: true }]]);
    };
    await blunder(cmp, f, settle); await press('.back');
    await blunder(cmp, f, settle); await press('.on');
    // Nach dem Fehler schlägt der Turm die Dame: Ende mit „Ab dem Fehler noch einmal“.
    begin(cmp, { fen: '7k/8/8/3r4/8/8/3Q4/3K4 w - - 0 1', user: 'w' }); await settle();
    move(f, 'd2', 'd4'); cmp.goOn(); await settle();
    expect(cmp.view()!.end).withContext('Dame geschlagen').not.toBeNull();
    await press('.critical');
    const next = el.querySelector('.new') as HTMLButtonElement;   // bleibt stehen: Fokus bleibt
    next.focus(); next.click(); await settle();
    expect(document.activeElement).toBe(el.querySelector('.new'));
  });

  it('Maia: „laden“ und „Wiederholen“ verschwinden mit dem Druck, der Fokus geht auf die Lage', async () => {
    const { cmp, f, el, settle } = await open('/endgames/duel/rook-knight');
    document.body.appendChild(f.nativeElement);
    clearTimeout((cmp as unknown as { timer: number }).timer);
    maia.download.and.callFake(() => { maia.status.set('downloading'); return Promise.resolve(true); });
    cmp.setHuman(true);
    for (const status of ['missing', 'error']) {
      maia.status.set(status); await settle();
      const b = el.querySelector('.maia-download') as HTMLButtonElement;
      b.focus(); b.click(); await settle();
      expect(b.isConnected).withContext(status).toBeFalse();
      expect(document.activeElement).withContext(status).toBe(el.querySelector('.status'));
    }
  });

  it('die Knöpfe bleiben stehen, während der Bot zieht; breit bleibt unter der Lagezeile nichts leer', async () => {
    const { cmp, f, el, settle } = await open('/endgames/duel/queen-rook');
    begin(cmp, { fen: `${QUEEN_ROOK_PHILIDOR} w - - 0 1`, user: 'w' }); await settle();
    const clock = handClock(), oracle = new TableOracle(tables);
    const play = () => { const best = oracle.now(cmp.view()!.fen).moves.filter(m => m.outcome === 1).sort((a, b) => a.mate! - b.mate!)[0]; move(f, best.from, best.to); };
    const at = (w: number, h: number) => inFrame(el, w, root => {
      const top = (s: string) => root.querySelector(s)!.getBoundingClientRect().top;
      const turn = root.querySelector('.turn')!;
      return { back: top('.actions .back'), next: top('.actions .new'), lines: Math.round(turn.getBoundingClientRect().height / parseFloat(getComputedStyle(turn.querySelector('span')!).lineHeight)) };
    }, h, true);
    const sizes = [[320, 640], [360, 740], [390, 844], [844, 390], [768, 1024], [1400, 900]];
    play(); clock.next(); await settle();
    expect(text(el.querySelector('.turn'))).toBe('Du bist am Zug: Diese Stellung ist gewonnen.');
    const mine = sizes.map(([w, h]) => at(w, h));
    play();
    expect(text(el.querySelector('.turn'))).toBe('Der Bot zieht …');
    const bot = sizes.map(([w, h]) => at(w, h));
    expect(bot.map(x => [x.back, x.next])).toEqual(mine.map(x => [x.back, x.next]));
    expect(mine[1].lines).withContext('360 px: der Text bricht um, sonst prüft der Test nichts').toBe(2);
    expect(bot[5].lines).withContext('breit').toBe(1);
  });

  describe('Ausfall der Datenbank', () => {
    const focused = async () => {
      const clock = handClock(), page = await open('/endgames/duel/rook-bishop');
      document.body.appendChild(page.f.nativeElement);
      return { clock, ...page, retry: () => page.el.querySelector('.retry') as HTMLButtonElement, status: page.el.querySelector('.status') };
    };
    const ok = () => of(answer('win', ['a1a2', 'Ra2', 'win']));

    it('die Nachfrage von selbst holt den Fokus nicht von der Seite', async () => {
      const { clock, cmp, settle } = await focused();
      (document.activeElement as HTMLElement | null)?.blur();
      clock.next(); await settle();
      expect(document.activeElement).withContext('noch Ausfall').toBe(document.body);
      lookup.and.returnValue(ok());
      clock.next(); await settle();
      expect(cmp.view()!.ready).toBeTrue();
      expect(document.activeElement).withContext('wieder da').toBe(document.body);
    });

    it('Hinweis, Knopf und sein Fokus bleiben während der Nachfrage stehen, erst der Erfolg räumt sie weg', async () => {
      const { clock, cmp, el, settle, retry, status } = await focused();
      const button = retry(); button.focus();
      const slow = new Subject<unknown>(); lookup.and.returnValue(slow);
      clock.next(); await settle();
      expect(cmp.waiting()).toBe('down');
      expect(retry()).toBe(button);
      slow.next({ status: 'unavailable', category: null, moves: [] }); slow.complete(); await settle();
      expect(retry()).toBe(button);
      expect(document.activeElement).toBe(button);
      lookup.and.returnValue(ok());
      clock.next(); await settle();
      expect(el.querySelector('.warn, .retry')).toBeNull();
      expect(document.activeElement).toBe(status);
    });

    it('„Wiederholen“ reagiert sofort, führt den Fokus nach und fragt nicht doppelt', async () => {
      const { clock, cmp, el, settle, retry, status } = await focused();
      const slow = new Subject<unknown>(); lookup.and.returnValue(slow); lookup.calls.reset();
      clock.next(); await settle();
      retry().focus(); retry().click(); await settle();
      expect(el.querySelector('.warn, .retry')).toBeNull();
      expect(text(el.querySelector('.turn'))).toBe('Stellung wird geprüft …');
      expect(document.activeElement).toBe(status);
      expect(lookup).withContext('die laufende Nachfrage zählt').toHaveBeenCalledTimes(1);
      slow.next({ status: 'unavailable', category: null, moves: [] }); slow.complete(); await settle();
      expect(cmp.waiting()).toBe('down');
      expect(clock.count).toBe(1);
      lookup.and.returnValue(ok()); lookup.calls.reset();
      retry().click(); await settle();
      expect(lookup).withContext('sonst fragt der Knopf').toHaveBeenCalledTimes(1);
      expect([cmp.waiting(), cmp.view()!.ready, clock.count]).toEqual([null, true, 0]);
    });

    it('fragt die Seite nicht mehr nach, steht auch nicht „wird geprüft“ da', async () => {
      const { clock, cmp, el, settle, retry } = await focused();
      expect(el.querySelector('.turn')).not.toBeNull();
      while (clock.next()) await settle();
      expect(cmp.waiting()).toBe('given-up');
      expect(el.querySelector('.turn')).toBeNull();
      const slow = new Subject<unknown>(); lookup.and.returnValue(slow);
      retry().click(); await settle();
      expect(text(el.querySelector('.turn'))).toBe('Stellung wird geprüft …');
    });
  });

  it('Brett, Meldung und Hauptknopf passen zusammen ins Bild; das Brett ist nie höher als das Fenster', async () => {
    const { cmp, f, el, settle } = await open('/endgames/duel/queen-rook');
    await blunder(cmp, f, settle);
    const at = (width: number, height: number) => inFrame(el, width, root => {
      const r = (s: string) => root.querySelector(s)!.getBoundingClientRect();
      root.ownerDocument.body.style.margin = '0';
      // Chessground schreibt feste Pixelmaße in das Original; hier zählt das Quadrat samt den 24 px darüber.
      root.querySelector<HTMLElement>('app-puzzle-board')!.outerHTML = '<div style="padding-top:24px"><div style="aspect-ratio:1"></div></div>';
      return { board: r('.board-section'), card: r('.status-card'), main: r('.actions .back'), top: root.getBoundingClientRect().top };
    }, height, true);
    const NAV = 64;
    for (const [w, h] of [[844, 390], [667, 375], [768, 1024], [820, 1180], [320, 640], [360, 740], [390, 844], [412, 915], [720, 450]]) {
      const { board, main, top } = at(w, h);
      expect(board.bottom - top + NAV).withContext(`Brett ${w}×${h}`).toBeLessThanOrEqual(h);
      expect(main.bottom - top + NAV).withContext(`Hauptknopf ${w}×${h}`).toBeLessThanOrEqual(h);
    }
    const quer = at(844, 390);
    expect(quer.board.right).withContext('quer nebeneinander').toBeLessThanOrEqual(quer.card.left);
    for (const [w, h] of [[360, 740], [390, 844], [412, 915]]) expect(at(w, h).board.width).withContext(`${w}: volle Breite`).toBeCloseTo(w * 0.96 - 32, 0);
    expect(at(320, 640).board.width).withContext('320: noch gut zu treffen').toBeGreaterThanOrEqual(200);
    const klein = at(195, 422);
    expect(klein.board.height).toBeLessThanOrEqual(422 - NAV);
    expect(klein.card.top - klein.board.bottom).withContext('Meldung direkt darunter').toBeLessThanOrEqual(24);
  });

  it('am Handy steht die Karte direkt unter dem Brett, die Umschalter darunter; breit bleiben sie über der Karte', async () => {
    const { el } = await open('/endgames/duel/queen-rook');
    const tops = (width: number) => inFrame(el, width, root => ['.board-section', '.status-card', '.stages'].map(s => root.querySelector(s)!.getBoundingClientRect().top));
    const [board, card, stages] = tops(390);
    expect(board).toBeLessThan(card);
    expect(card).toBeLessThan(stages);
    const wide = tops(1200);
    expect(wide[2]).toBeLessThan(wide[1]);
    expect(!!(el.querySelector('.status-card')!.compareDocumentPosition(el.querySelector('.stages')!) & Node.DOCUMENT_POSITION_FOLLOWING)).withContext('Tab-Reihenfolge').toBeTrue();
  });

  it('unbekanntes Endspiel führt zur Übersicht, dort stehen beide mit ihren zwei Seiten', async () => {
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/endgames/duel/nix');
    await h.fixture.whenStable(); h.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/endgames');
    const el = h.routeNativeElement!;
    expect(Array.from(el.querySelectorAll('.duels h3')).map(text)).toEqual(['Dame gegen Turm', 'Turm und Läufer gegen Turm', 'Turm und Springer gegen Turm']);
    expect(Array.from(el.querySelectorAll('.duels app-endgame-progress')).map(p => Array.from(p.querySelectorAll('.rh-dots > span')).map(text)).slice(0, 2)).toEqual([['Dame', 'Noch nicht gelöst'], ['Turm', 'Noch nicht gespielt']]);
  });

  describe('mit Konto', () => {
    const ids = ['rookhub_endgames_5', 'rookhub_endgames_6', 'rookhub_user'], clear = () => ids.forEach(k => localStorage.removeItem(k));
    const session = (id: number) => JSON.stringify({ token: `e30.e30.${id}`, username: `u${id}`, userId: id, isAdmin: false });
    const entry = (id: number) => JSON.parse(localStorage.getItem(`rookhub_endgames_${id}`) ?? '{}');
    beforeEach(() => { clear(); localStorage.setItem('rookhub_user', session(5)); });
    afterEach(clear);

    it('wer eine Art wählt, behält die Seite dazu, auch wenn vom Konto inzwischen die andere kam', async () => {
      const { cmp } = await open('/endgames/duel/queen-rook');
      await new Promise(r => setTimeout(r, SYNC_DELAY_MS + 50));
      TestBed.inject(HttpTestingController).expectOne('/api/endgames/progress').flush({ own: {}, others: {}, settings: { 'queen-rook:side': 'weak' } });
      cmp.setKind('random');
      cmp.newPosition();
      expect([cmp.side(), cmp.kind()]).toEqual(['strong', 'random']);
    });

    it('Kontowechsel in einem anderen Tab: Schalter und jede neue Übung gehören dem neuen Konto', async () => {
      const { cmp, f, settle } = await open('/endgames/duel/queen-rook');
      localStorage.setItem('rookhub_user', session(6));
      window.dispatchEvent(new StorageEvent('storage', { key: 'rookhub_user', newValue: session(6) }));
      cmp.setTricky(true);
      cmp.setStrength('strong');
      cmp.setHuman(true);
      cmp.setKind('random');
      cmp.setSide('weak');
      expect(entry(5).stages).toBeUndefined();
      expect(entry(6).stages).toEqual({ tricky: 'on', strength: 'strong', human: 'on', 'queen-rook:side': 'weak', 'queen-rook:strong': 'random' });
      cmp.setSide('strong');
      begin(cmp, { fen: '7k/8/8/3r4/8/8/3Q4/3K4 w - - 0 1', user: 'w' }); await settle();
      move(f, 'd2', 'd5'); await settle();
      expect(entry(5).themes).toBeUndefined();
      expect(Object.keys(entry(6).themes)).toEqual(['queen-rook-strong-random']);
    });
  });

  it('mit Konto: Seite, Art, Stärke und Schalter vom Konto gelten erst ab der nächsten Stellung', async () => {
    const clear = () => { localStorage.removeItem('rookhub_endgames_5'); localStorage.removeItem('rookhub_user'); };
    clear();
    localStorage.setItem('rookhub_user', JSON.stringify({ token: 'e30.e30.5', username: 'u5', userId: 5, isAdmin: false }));
    try {
      const { cmp } = await open('/endgames/duel/queen-rook');
      const start = cmp.start(), now = () => [cmp.side(), cmp.kind(), cmp.strength(), cmp.tricky(), cmp.human()];
      await new Promise(r => setTimeout(r, SYNC_DELAY_MS + 50));
      TestBed.inject(HttpTestingController).expectOne('/api/endgames/progress').flush({ own: {}, others: { 'queen-rook-strong-philidor': { solved: 3, best: 0 } },
        settings: { 'queen-rook:side': 'weak', 'queen-rook:weak': 'random', strength: 'strong', tricky: 'on', human: 'on' } });
      expect(cmp.start()).toBe(start);
      expect(now()).toEqual(['strong', 'philidor', 'medium', false, false]);
      expect(cmp.progress().solved).toBe(3);
      cmp.newPosition();
      expect(now()).toEqual(['weak', 'random', 'strong', true, true]);
      expect(cmp.start()!.user).toBe('b');
      cmp.setKind('philidor');
      cmp.newPosition();
      expect(now().slice(0, 2)).toEqual(['weak', 'philidor']);
    } finally { clear(); }
  });

  // ── Design-Check d15 ───────────────────────────────────────────────────────────────────────────

  // Je Sprache ein eigener Test: alle vier in einem liefen unter Last in das 5-s-Limit.
  for (const duel of ['rook-bishop', 'queen-rook']) for (const lang of ['en', 'hr', 'hu', 'de']) it(`d15 ${duel} (${lang}): die Startstellungen stehen breit und am Handy in einer Zeile; bei 320 px füllt jede Zeile die Gruppe`, async () => {
    const { el, settle } = await open('/endgames/duel/' + duel);
    const rows = (width: number, height = 1080) => inFrame(el, width, root => {
      const group = root.querySelector('.kinds')!.getBoundingClientRect(), by = new Map<number, number>();
      for (const t of Array.from(root.querySelectorAll('.kinds mat-button-toggle'))) { const b = t.getBoundingClientRect(); by.set(b.top, Math.max(by.get(b.top) ?? 0, b.right)); }
      return { count: by.size, gaps: [...by.values()].map(r => group.right - r), radius: getComputedStyle(root.querySelector('.kinds')!).borderTopLeftRadius };
    }, height);
    {
      applyTranslations(lang, await loadTranslations(lang)); await settle();
      for (const w of [1920, 1366, 390]) expect(rows(w).count).withContext(`${lang} ${w}`).toBe(1);
      // Schmale Seitenspalte neben dem Brett: eine Zeile, oder die Segmente füllen ihre Zeilen und die Gruppe ist keine Pille mehr.
      for (const [w, h] of [[1024, 768], [1024, 1366], [1199, 1000], [1200, 1000], [1280, 1024]]) {
        const m = rows(w, h), at = `${lang} ${w} × ${h}`;
        if (m.count === 1) continue;
        for (const g of m.gaps) expect(g).withContext(at).toBeLessThanOrEqual(2);
        expect(m.radius).withContext(at).toBe('12px');
      }
    }
    for (const g of rows(320).gaps) expect(g).toBeLessThanOrEqual(2);
  });

  it('d15: am Touchgerät sind die Umschalter 44 px hoch', async () => {
    const { el } = await open('/endgames/duel/rook-knight');
    const heights = inFrame(el, 820, root => Array.from(root.querySelectorAll('.stages .mat-button-toggle-button')).map(b => b.getBoundingClientRect().height), 1180, true);
    expect(heights.length).toBeGreaterThan(0);
    for (const h of heights) expect(h).toBeGreaterThanOrEqual(44);
  });

  it('d15: bricht der Titel am Handy um, steht das ? in seiner letzten Zeile direkt hinter dem Text', async () => {
    const { el } = await open('/endgames/duel/rook-knight');
    const m = inFrame(el, 390, root => {
      const h1 = root.querySelector('.header h1')!, range = root.ownerDocument.createRange();
      range.selectNodeContents(h1.firstChild!);
      const lines = Array.from(range.getClientRects()), last = lines[lines.length - 1], q = h1.querySelector('app-help-hint')!.getBoundingClientRect();
      return { lines: lines.length, middle: q.top + q.height / 2, top: last.top, bottom: last.bottom, gap: q.left - last.right };
    });
    expect(m.lines).toBeGreaterThan(1);
    expect(m.middle).toBeGreaterThan(m.top);
    expect(m.middle).toBeLessThan(m.bottom);
    expect(m.gap).toBeLessThan(16);
  });
});
