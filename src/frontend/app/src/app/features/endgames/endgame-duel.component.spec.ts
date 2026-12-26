import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { TranslationObject, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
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

  it('Maia: Schalter bei „Trotzdem gewinnen“, Modell erst auf Knopfdruck; ihr Zug kommt aufs Brett, ihr Fehler zählt als Chance', async () => {
    const move = (uci: string, san: string, category: string) => ({ uci, san, category, dtm: category === 'draw' ? 0 : 30 });
    const answers: Record<string, unknown> = {
      b: { status: 'ok', category: 'draw', dtm: 0, moves: [move('d1d2', 'Rd2', 'loss'), move('e8d8', 'Kd8', 'draw')] },
      w: { status: 'ok', category: 'win', dtm: 29, moves: [move('a7b7', 'Rb7', 'win')] },
    };
    lookup.and.callFake((fen: string) => of(answers[fen.split(' ')[1]]));
    const { cmp, el, settle } = await open('/endgames/duel/rook-knight');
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

  it('unbekanntes Endspiel führt zur Übersicht, dort stehen beide mit ihren zwei Seiten', async () => {
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/endgames/duel/nix');
    await h.fixture.whenStable(); h.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/endgames');
    const el = h.routeNativeElement!;
    expect(Array.from(el.querySelectorAll('.duels h3')).map(text)).toEqual(['Dame gegen Turm', 'Turm und Läufer gegen Turm', 'Turm und Springer gegen Turm']);
    expect(Array.from(el.querySelectorAll('.duels app-endgame-progress')).map(text).slice(0, 2)).toEqual(['Dame: Noch nicht gelöst', 'Turm: Noch nicht gespielt']);
  });
});
