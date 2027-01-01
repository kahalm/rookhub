import { Component, input, output, signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { MergedTreeMove, MergedTreeRepertoire } from '../../../core/repertoire.service';
import { ChessBoardComponent, UserBoardMove } from '../../../shared/pgn-viewer/chess-board.component';
import { ADVANCE_MS, HINT_PLAYED_MS, OPP_MOVE_DELAY_MS } from '../repertoire-trainer-state';
import { MergedTrainComponent } from './merged-train.component';
import { GameCheckService } from '../game-check/game-check.service';
import { TREE_FRAME, TREE_NARROW } from './tree-frame';

/** Handybreite; steht für die bisherigen Tests auf breit, egal wie groß das Karma-Fenster ist. */
const narrow = signal(false);

@Component({ selector: 'app-chess-board', standalone: true, template: '' })
class FakeBoardComponent {
  readonly taskKey = input<unknown>(); readonly fen = input(''); readonly lastMove = input<unknown>(); readonly flipped = input(false);
  readonly playable = input(false); readonly userMove = output<UserBoardMove>();
}

@Component({ selector: 'test-page', standalone: true, template: '' })
class FakePageComponent {}

const rep = (over: Partial<MergedTreeRepertoire> = {}): MergedTreeRepertoire =>
  ({ id: 1, name: 'Rep', shared: false, prep: false, selected: true, pending: false, mainlineCount: 0, ...over });
const mv = (san: string, uci: string, over: Partial<MergedTreeMove> = {}): MergedTreeMove =>
  ({ san, uci, lineCount: 1, transposition: false, variationOnly: false, own: false, ownFile: false, repertoires: [], ...over });

describe('MergedTrainComponent (Stellungen üben)', () => {
  let http: HttpTestingController, harness: RouterTestingHarness, page: MergedTrainComponent;
  /** Jede Anfrage der Seite, für die Prüfung „kein Lernstand“. */
  let urls: string[];
  let bodies: Record<string, unknown>[];
  let pending: boolean;
  /** Die Baum-Anfragen scheitern. */
  let failing: boolean;
  /** Stellungen aus „Partien prüfen“. */
  let reviewFens: string[];
  /** An der Grundstellung steht neben e4 ein eigener Zug d4: e4 ist verdrängt. */
  let ownD4: boolean;
  /** Repertoire 7 hat an der Grundstellung e4 und d4. */
  let twoInOne: boolean;
  /** Der Baum kennt keinen Zug. */
  let noMoves: boolean;
  /** Die Repertoires der Antwort; sonst ein gewähltes. */
  let reps: MergedTreeRepertoire[] | null;

  /** Weiß: e4, Schwarz: e5, danach Ende. */
  const movesFor = (fen: string): MergedTreeMove[] => noMoves ? [] : twoInOne && fen.includes('PPPPPPPP')
    ? [['e4', 'e2e4'], ['d4', 'd2d4']].map(([san, uci]) => mv(san, uci, { repertoires: [{ id: 7, lineCount: 1, transposition: false }] })) :
    fen.includes('PPPPPPPP') ? [mv('e4', 'e2e4'), ...(ownD4 ? [mv('d4', 'd2d4', { own: true })] : [])] : fen.includes(' b ') ? [mv('e5', 'e7e5')] : [];

  function answer(): void {
    for (let i = 0; i < 5; i++) {
      const open: TestRequest[] = http.match(() => true);
      for (const r of open) {
        urls.push(r.request.url);
        if (r.request.url.includes('view-state')) { r.flush({ color: 'w', include: [7], exclude: [8] }); continue; }
        if (r.request.url.endsWith('/training/decisions')) { r.flush(decisions); continue; }
        bodies.push(r.request.body);
        if (failing) { r.flush('kaputt', { status: 500, statusText: 'Server Error' }); continue; }
        r.flush({ known: true, moves: movesFor(r.request.body.fen), repertoires: reps ?? [rep({ pending })] });
      }
      tick();
    }
  }
  let decisions: Record<number, unknown>;
  beforeEach(() => { decisions = {}; twoInOne = false; });
  function settle(ms = 0): void { tick(ms); answer(); harness.detectChanges(); }
  const el = () => harness.routeNativeElement as HTMLElement;
  const click = (selector: string) => { el().querySelector<HTMLElement>(selector)!.click(); settle(); };
  const move = (from: string, to: string) => { page.onBoardMove({ from, to, san: '', fen: '' }); settle(); };

  function open(query = '', path = '/repertoires/tree/train'): void {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideTranslateService(),
        { provide: TREE_NARROW, useValue: narrow },
        provideRouter([
          { path: 'repertoires/tree/train', component: MergedTrainComponent },
          { path: 'repertoires/check/train', component: MergedTrainComponent, data: { positions: 'gameCheck' } },
          { path: 'repertoires/check', component: FakePageComponent },
        ]),
        { provide: GameCheckService, useValue: { get reviewFens() { return reviewFens; } } },
      ],
    });
    TestBed.overrideComponent(MergedTrainComponent, { remove: { imports: [ChessBoardComponent] }, add: { imports: [FakeBoardComponent] } });
    http = TestBed.inject(HttpTestingController);
    RouterTestingHarness.create().then(h => (harness = h));
    tick();
    harness.navigateByUrl(path + query).then(c => (page = c as MergedTrainComponent));
    settle();
  }

  /** Leertaste/Enter dort, wo der Fokus steht; `false` im Ergebnis-Ereignis = die Seite hat die Taste nicht genommen. */
  function press(init: KeyboardEventInit = {}, target: Element = document.body): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    settle();
    return event;
  }

  beforeEach(() => { urls = []; bodies = []; pending = false; failing = false; ownD4 = false; reviewFens = []; noMoves = false; reps = null; narrow.set(false); });

  it('„Diese Stellen wiederholen“: nur diese Stellungen, Farbe je Stellung, kein Lernstand, Rückweg zur Prüfung', fakeAsync(() => {
    reviewFens = ['rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'];
    open('', '/repertoires/check/train');
    expect(bodies).toEqual([jasmine.objectContaining({ fen: reviewFens[0], color: 'b', include: [7], exclude: [8] })]);
    expect(el().querySelector('.back-link')!.getAttribute('href')).toBe('/repertoires/check');
    move('e7', 'e5');
    settle(ADVANCE_MS.correct);
    expect(page.session.phase).toBe('DONE');
    expect(urls.filter(u => u.includes('training/') && u !== '/api/repertoires/training/decisions')).toEqual([]);   // Entscheidungen werden nur gelesen
  }));

  it('Fehlerliste: Nummer und Zug ohne Leerzeichen, Schwarz mit „…“ (DESIGN 5.14)', fakeAsync(() => {
    reviewFens = ['rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'];
    open('', '/repertoires/check/train');
    move('d7', 'd5');
    page.session.finish();
    settle();
    expect(el().querySelector('.mistakes li span')!.textContent).toBe('1…e5');
  }));

  it('ohne Ergebnis (neu geladen) geht es zurück zur Prüfung', fakeAsync(() => {
    open('', '/repertoires/check/train');
    expect(el().tagName.toLowerCase()).toBe('test-page');
    expect(bodies).toEqual([]);
  }));

  it('Leertaste/Enter nach einem Fehlzug: nochmal — nicht mit Zusatztaste und nicht durch Tastenwiederholung', fakeAsync(() => {
    open('?color=w');
    move('d2', 'd4');
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { repeat: true }, { key: 'x' }]) {
      expect(press(init).defaultPrevented).withContext(JSON.stringify(init)).toBeFalse();
      expect(page.session.phase).withContext(JSON.stringify(init)).toBe('WRONG');
    }
    expect(press({ key: 'Enter' }).defaultPrevented).toBeTrue();
    expect(page.session.phase).toBe('ASK');
  }));

  it('als Alternative gewählter Zug: Hinweis statt Fehler', fakeAsync(() => {
    twoInOne = true;
    decisions = { 7: { lines: {}, choices: { 'w|rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq': 'e2e4' } } };
    open('?color=w');
    move('d2', 'd4');
    expect([page.session.phase, page.session.hint, page.session.ownMoves]).toEqual(['HINT', 'displaced', ['e4']]);
    settle(HINT_PLAYED_MS);
  }));

  it('verdrängter Kurszug: eigener Hinweistext, nicht der für Varianten', fakeAsync(() => {
    ownD4 = true;
    open('?color=w');
    const spoken = spyOn(page, 'spokenSan').and.callThrough();
    move('e2', 'e4');
    expect(spoken).withContext('Vorleser hören Buchstaben').toHaveBeenCalledWith(['d4']);
    const hint = el().querySelector('.status.hint')!.textContent!;
    expect(hint).toContain('repertoire.mergedTree.train.displaced');
    expect(hint).not.toContain('variationOnly');
    settle(HINT_PLAYED_MS);
  }));

  it('am Wegende führt die Leertaste weiter; eine gehaltene Taste nur einmal', fakeAsync(() => {
    open('?color=w');
    move('e2', 'e4');
    settle(ADVANCE_MS.correct);
    settle(OPP_MOVE_DELAY_MS);
    expect(page.session.phase).toBe('END');
    expect(press().defaultPrevented).toBeTrue();
    expect(page.session.phase).toBe('DONE');
    expect(press({ repeat: true }).defaultPrevented).toBeTrue();
  }));

  it('mit Fokus auf einem Knopf oder Link gilt dessen Aktion, nicht „nochmal“', fakeAsync(() => {
    open('?color=w');
    move('d2', 'd4');
    for (const selector of ['.show-solution', '.finish', '.back-link', '.finish mat-icon']) {
      for (const key of [' ', 'Enter']) {
        expect(press({ key }, el().querySelector(selector)!).defaultPrevented).withContext(selector).toBeFalse();
        expect(page.session.phase).withContext(selector).toBe('WRONG');
      }
    }
  }));

  it('Netzfehler: Fehleranzeige, „Erneut versuchen“ setzt die Sitzung fort', fakeAsync(() => {
    failing = true;
    open('?color=w');
    expect(page.session.phase).toBe('ERROR');
    expect(el().querySelector('app-load-error')).not.toBeNull();
    failing = false;
    click('app-load-error button.retry');
    expect(el().querySelector('app-load-error')).toBeNull();
    expect(page.session.phase).toBe('ASK');
  }));

  it('startet hinter dem Zugpfad mit der Auswahl des Nutzers; der Gegner zieht zuerst', fakeAsync(() => {
    open('?moves=e4,Qh8&color=w');
    expect(bodies[0]['color']).toBe('w');
    expect(bodies[0]['include']).toEqual([7]);
    expect(bodies[0]['exclude']).toEqual([8]);
    expect(String(bodies[0]['fen'])).toContain(' b ');
    expect(page.session.phase).toBe('OPP');
    settle(OPP_MOVE_DELAY_MS);
    expect(page.session.fen).toContain('4p3');
    expect(el().querySelector('.back-link')!.getAttribute('href')).toBe('/repertoires/tree?moves=e4&color=w');
  }));

  it('aus dem Baum eines einzelnen Repertoires: übt nur dieses und führt dorthin zurück', fakeAsync(() => {
    open('?moves=e4&color=w&only=2,3');
    expect(bodies[0]['only']).toEqual([2, 3]);
    expect(el().querySelector('.back-link')!.getAttribute('href')).toBe('/repertoires/tree?moves=e4&color=w&only=2,3');
  }));

  it('eine ganze Sitzung fragt nur Baum und Entscheidungen ab, nie den Lernstand, und sagt das auch', fakeAsync(() => {
    open('?color=w');
    expect(el().textContent).toContain('repertoire.mergedTree.train.noProgress');
    move('d2', 'd4');
    expect(page.session.phase).toBe('WRONG');
    click('.retry-move');
    move('e2', 'e4');
    expect(page.session.phase).toBe('GOOD');
    settle(ADVANCE_MS.correct);
    settle(OPP_MOVE_DELAY_MS);
    click('.finish');
    expect(el().querySelector('.questions')).not.toBeNull();
    expect(el().querySelectorAll('.mistakes li').length).toBe(1);
    click('.practise-again');
    expect(page.session.phase).toBe('ASK');
    expect(urls.length).toBeGreaterThan(1);
    expect(urls.filter(u => u.includes('training/') && u !== '/api/repertoires/training/decisions')).toEqual([]);
  }));

  it('sagt, wenn ein gewähltes Repertoire noch eingelesen wird', fakeAsync(() => {
    pending = true;
    open();
    expect(el().querySelector('.note.pending')).not.toBeNull();
  }));

  it('ohne unfertiges Repertoire kein Hinweis', fakeAsync(() => {
    open();
    expect(el().querySelector('.note.pending')).toBeNull();
  }));

  it('am Handy: Aktionen in der Leiste unten, Zustand und Hinweise im Inhaltsbereich', fakeAsync(() => {
    narrow.set(true);
    pending = true;
    open('?color=w');
    move('d2', 'd4');
    for (const selector of ['.retry-move', '.show-solution', '.finish']) {
      const button = el().querySelector<HTMLElement>(`.bar ${selector}`)!;
      expect(button.getBoundingClientRect().height).withContext(selector).toBeGreaterThanOrEqual(44);
    }
    expect(el().querySelector('.side .actions')).toBeNull();
    expect(el().querySelector('.side .status.wrong')).not.toBeNull();
    expect(el().querySelector('.side .note.pending')).not.toBeNull();
    expect(el().querySelectorAll('.note.pending').length).toBe(1);
    click('.bar .show-solution');
    click('.bar .next');
    click('.bar .finish');
    expect(el().querySelector('.bar')).toBeNull();
    expect(el().querySelector('.summary .practise-again')).not.toBeNull();
    expect(el().querySelector('.summary .note.pending')).not.toBeNull();
  }));

  it('am Handy: „Lösung zeigen“ und „Beenden“ behalten nach einem Fehlzug ihren Platz', fakeAsync(() => {
    narrow.set(true);
    open('?color=w');
    el().style.width = '320px';
    const place = (selector: string) => {
      const r = el().querySelector(`.bar ${selector}`)!.getBoundingClientRect();
      return [Math.round(r.left), Math.round(r.top)];
    };
    const before = ['.show-solution', '.finish'].map(place);
    move('d2', 'd4');
    expect(['.show-solution', '.finish'].map(place)).toEqual(before);
    const retry = place('.retry-move');
    click('.bar .show-solution');
    expect([place('.next'), place('.finish')]).toEqual([retry, before[1]]);
  }));

  it('die Body-Klasse gilt nur schmal; breit stehen die Aktionen wieder neben dem Brett', fakeAsync(() => {
    const framed = () => document.body.classList.contains(TREE_FRAME);
    narrow.set(true);
    open('?color=w');
    expect(framed()).toBeTrue();
    narrow.set(false);
    settle();
    expect(framed()).toBeFalse();
    expect(el().querySelector('.bar')).toBeNull();
    expect(el().querySelector('.side .actions .finish')).not.toBeNull();
    narrow.set(true);
    settle();
    harness.fixture.destroy();
    expect(framed()).toBeFalse();
  }));

  describe('nichts zu üben: Grund und ein Weg weiter statt „Ende des Wegs“', () => {
    const P = 'repertoire.mergedTree.';
    const cases: [string, string, () => void, string | null, string][] = [
      ['kein Repertoire', '?color=w', () => (reps = []), P + 'noRepertoires', '/repertoires'],
      ['keins ausgewählt', '?color=w', () => (reps = [rep({ selected: false })]), P + 'noneSelected', '/repertoires/tree?color=w'],
      ['keine Linien für Schwarz', '?color=b', () => {}, P + 'noLinesBlack', '/repertoires/tree?color=b'],
      ['Stellung ohne Zug', '?moves=e4&color=w', () => {}, P + 'train.nothingHere', '/repertoires/tree?moves=e4&color=w'],
      ['wird noch eingelesen', '?color=w', () => (pending = true), null, '/repertoires/tree?color=w'],
    ];
    for (const [name, query, given, key, href] of cases) {
      for (const phone of [false, true]) {
        it(name + (phone ? ' (Handy)' : ''), fakeAsync(() => {
          noMoves = true;
          given();
          narrow.set(phone);
          open(query);
          const box = el().querySelector('.empty-state')!;
          expect(box.querySelector('p')?.textContent ?? null).toBe(key);
          expect(box.querySelector('a')!.getAttribute('href')).toBe(href);
          expect(el().textContent).not.toContain('train.pathEnd');
          expect(el().querySelector('.next, .finish, .bar')).toBeNull();
          expect(!!el().querySelector('.note.pending')).toBe(key === null);
        }));
      }
    }
  });
});
