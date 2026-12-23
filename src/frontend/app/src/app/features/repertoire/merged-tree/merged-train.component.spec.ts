import { Component, input, output } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { MergedTreeMove, MergedTreeRepertoire } from '../../../core/repertoire.service';
import { ChessBoardComponent, UserBoardMove } from '../../../shared/pgn-viewer/chess-board.component';
import { ADVANCE_MS, OPP_MOVE_DELAY_MS } from '../repertoire-trainer-state';
import { MergedTrainComponent } from './merged-train.component';

@Component({ selector: 'app-chess-board', standalone: true, template: '' })
class FakeBoardComponent {
  readonly fen = input(''); readonly lastMove = input<unknown>(); readonly flipped = input(false);
  readonly playable = input(false); readonly userMove = output<UserBoardMove>();
}

const rep = (over: Partial<MergedTreeRepertoire> = {}): MergedTreeRepertoire =>
  ({ id: 1, name: 'Rep', shared: false, prep: false, selected: true, pending: false, mainlineCount: 0, ...over });
const mv = (san: string, uci: string): MergedTreeMove =>
  ({ san, uci, lineCount: 1, transposition: false, variationOnly: false, repertoires: [] });

describe('MergedTrainComponent (Stellungen üben)', () => {
  let http: HttpTestingController, harness: RouterTestingHarness, page: MergedTrainComponent;
  /** Jede Anfrage der Seite, für die Prüfung „kein Lernstand“. */
  let urls: string[];
  let bodies: Record<string, unknown>[];
  let pending: boolean;

  /** Weiß: e4, Schwarz: e5, danach Ende. */
  const movesFor = (fen: string): MergedTreeMove[] =>
    fen.includes('PPPPPPPP') ? [mv('e4', 'e2e4')] : fen.includes(' b ') ? [mv('e5', 'e7e5')] : [];

  function answer(): void {
    for (let i = 0; i < 5; i++) {
      const open: TestRequest[] = http.match(() => true);
      for (const r of open) {
        urls.push(r.request.url);
        if (r.request.url.includes('view-state')) { r.flush({ color: 'w', include: [7], exclude: [8] }); continue; }
        bodies.push(r.request.body);
        r.flush({ known: true, moves: movesFor(r.request.body.fen), repertoires: [rep({ pending })] });
      }
      tick();
    }
  }
  function settle(ms = 0): void { tick(ms); answer(); harness.detectChanges(); }
  const el = () => harness.routeNativeElement as HTMLElement;
  const click = (selector: string) => { el().querySelector<HTMLElement>(selector)!.click(); settle(); };
  const move = (from: string, to: string) => { page.onBoardMove({ from, to, san: '', fen: '' }); settle(); };

  function open(query = ''): void {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideTranslateService(),
        provideRouter([{ path: 'repertoires/tree/train', component: MergedTrainComponent }]),
      ],
    });
    TestBed.overrideComponent(MergedTrainComponent, { remove: { imports: [ChessBoardComponent] }, add: { imports: [FakeBoardComponent] } });
    http = TestBed.inject(HttpTestingController);
    RouterTestingHarness.create().then(h => (harness = h));
    tick();
    harness.navigateByUrl('/repertoires/tree/train' + query, MergedTrainComponent).then(c => (page = c));
    settle();
  }

  beforeEach(() => { urls = []; bodies = []; pending = false; });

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

  it('eine ganze Sitzung fragt nur den Baum ab, nie training/, und sagt das auch', fakeAsync(() => {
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
    expect(urls.filter(u => u.includes('training/'))).toEqual([]);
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
});
