import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { RepertoireHolesComponent, HoleBoardView } from './repertoire-holes.component';
import { ExplorerAnalysisResult, ExplorerSources, RepertoireExplorerService, RepertoireHole } from './repertoire-explorer.service';
import { ParsedGame, parsePgnText } from '../../shared/pgn-viewer/pgn-parser';

const PGN_BLACK = [
  '[Event "Rep"]', '[White "Sizilianisch"]', '[Black "Schwarz gegen e4"]', '', '1. e4 c5 2. Nf3 d6 *', '',
].join('\n');
const PGN_MIXED = PGN_BLACK + '\n' + [
  '[Event "Rep"]', '[White "Londoner"]', '[Black "Weiss mit d4"]', '', '1. d4 d5 2. Bf4 *', '',
].join('\n');

const HOLE: RepertoireHole = {
  color: 'b', fen: 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', startFen: null,
  path: ['e4', 'c5'], san: 'Nc3', uci: 'b1c3', share: 0.3, games: 300, positionGames: 1000,
  frequency: 0.15, opening: 'Sicilian Defense: Closed', eco: 'B23',
};

function result(extra: Partial<ExplorerAnalysisResult> = {}): ExplorerAnalysisResult {
  return {
    complete: true, positionsAnalyzed: 2, positionsPending: 0, rateLimited: false, retryAfterSeconds: null,
    tokenMissing: false, tokenInvalid: false, fetchFailed: false, holes: [HOLE], lineFrequencies: null, ...extra,
  };
}

function games(pgn: string): ParsedGame[] { return parsePgnText(pgn); }

const ONLINE_ONLY: ExplorerSources = { online: true, local: false, localRatings: [], localSpeeds: [] };
const WITH_LOCAL: ExplorerSources = {
  online: true, local: true, localRatings: [1600, 1800, 2000, 2200, 2500], localSpeeds: ['blitz', 'rapid', 'classical', 'correspondence'],
};

describe('RepertoireHolesComponent', () => {
  afterEach(() => {
    localStorage.removeItem('rookhub_explorer_settings');
    localStorage.removeItem('rookhub_rep_train_chaptercolor_5');
  });

  function make(pgn: string, explorer: any, sources: ExplorerSources = ONLINE_ONLY, dialog: any = null): RepertoireHolesComponent {
    explorer.sources ??= () => of(sources);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: MatDialog, useValue: dialog ?? {} }] });
    const c = TestBed.runInInjectionContext(() => new RepertoireHolesComponent(explorer));
    c.repertoireId = 5;
    c.games = games(pgn);
    c.ngOnInit();
    c.ngOnChanges();
    return c;
  }

  it('mit Auswahl des Gesamtbaums: beide Farben wählbar, gefragt wird die Auswahl, das Loch bringt seinen Weg mit', () => {
    const explorer = { run: jasmine.createSpy('run').and.returnValue(of(result())) };
    const c = make('', explorer);
    const scope = { color: 'b' as const, include: [], exclude: [3] };
    Object.assign(c, { scope: () => scope });
    c.ngOnChanges();
    const colors: string[] = [], views: (HoleBoardView | null)[] = [];
    c.scopeColor.subscribe(x => colors.push(x));
    c.holeSelected.subscribe(v => views.push(v));

    expect([c.colorsPresent(), c.color()]).toEqual([['w', 'b'], 'b']);
    c.start();
    expect(explorer.run.calls.mostRecent().args[0]).toBe(scope);
    c.select(HOLE);
    expect(views.at(-1)?.path).toEqual(['e4', 'c5']);
    c.select({ ...HOLE, startFen: HOLE.fen });
    expect(views.at(-1)?.path).withContext('eigene Startstellung: im Baum nicht erreichbar').toBeUndefined();
    c.setColor('w');
    expect(colors).toEqual(['w']);
    expect(c.result()).toBeNull();
  });

  it('detects the side from the chapters and sends chapter colours with the request', () => {
    const explorer = { run: jasmine.createSpy('run').and.returnValue(of(result())) };
    const c = make(PGN_BLACK, explorer);

    expect(c.colorsPresent()).toEqual(['b']);
    expect(c.color()).toBe('b');

    c.start();

    const [id, req] = explorer.run.calls.mostRecent().args;
    expect(id).toBe(5);
    expect(req.color).toBe('b');
    expect(req.chapterColors).toEqual({ 'Schwarz gegen e4': 'b' });
    expect(req.includeHoles).toBeTrue();
    expect(req.thresholdPercent).toBe(1);
    expect(c.result()!.holes.length).toBe(1);
    expect(c.running()).toBeFalse();
  });

  it('offers both colours for a mixed repertoire; switching colour clears the result', () => {
    const c = make(PGN_MIXED, { run: () => of(result()) });
    expect(c.colorsPresent()).toEqual(['w', 'b']);

    c.start();
    expect(c.result()).not.toBeNull();
    c.setColor(c.color() === 'w' ? 'b' : 'w');
    expect(c.result()).toBeNull();
  });

  // a1-rk-holes-karte-leer-hoch: die Detailseite hält die Karte vor der ersten Suche so hoch wie ihren Inhalt.
  it('reports when a search is active (start) and when its result is discarded', () => {
    const c = make(PGN_MIXED, { run: () => of(result()) });
    const seen: boolean[] = [];
    c.searchActive.subscribe(v => seen.push(v));

    c.start();
    expect(seen).toEqual([true]);
    c.setColor(c.color() === 'w' ? 'b' : 'w');
    expect(seen).toEqual([true, false]);
  });

  it('übernommene Einstellungen werden gemerkt und gelten für die nächste Suche', () => {
    const explorer = { run: jasmine.createSpy('run').and.returnValue(of(result())) };
    const c = make(PGN_BLACK, explorer);

    c.applySettings({ ...c.settings(), database: 'lichess', ratings: [1800, 2000], thresholdPercent: 3.5 });
    expect(explorer.run).not.toHaveBeenCalled();   // noch keine Suche → nichts starten
    c.start();
    const req = explorer.run.calls.mostRecent().args[1];
    expect(req.thresholdPercent).toBe(3.5);
    expect(req.ratings).toEqual([1800, 2000]);
    expect(JSON.parse(localStorage.getItem('rookhub_explorer_settings')!).ratings).toEqual([1800, 2000]);
  });

  it('geänderte Einstellungen starten eine schon gelaufene Suche neu, unveränderte nicht', () => {
    const explorer = { run: jasmine.createSpy('run').and.returnValue(of(result())) };
    const c = make(PGN_BLACK, explorer);
    c.start();
    expect(explorer.run).toHaveBeenCalledTimes(1);

    c.applySettings({ ...c.settings() });
    expect(explorer.run).toHaveBeenCalledTimes(1);
    c.applySettings({ ...c.settings(), thresholdPercent: 5 });
    expect(explorer.run).toHaveBeenCalledTimes(2);
    expect(explorer.run.calls.mostRecent().args[1].thresholdPercent).toBe(5);
  });

  it('⚙ öffnet den Einstellungs-Dialog mit der geltenden Auswahl und übernimmt sein Ergebnis', () => {
    const afterClosed = jasmine.createSpy('afterClosed');
    const dialog = { open: jasmine.createSpy('open').and.returnValue({ afterClosed }) };
    const c = make(PGN_BLACK, { run: () => of(result()) }, WITH_LOCAL, dialog);
    const chosen = { ...c.settings(), database: 'lichess' as const, ratings: [2000, 2200] };
    afterClosed.and.returnValue(of(chosen));

    c.openSettings();

    const data = dialog.open.calls.mostRecent().args[1].data;
    expect(data.settings.source).toBe('local');
    expect(data.sources).toBe(WITH_LOCAL);
    expect(c.settings()).toEqual(chosen);

    afterClosed.and.returnValue(of(undefined));   // Abbrechen ändert nichts
    c.openSettings();
    expect(c.settings()).toEqual(chosen);
  });

  it('cannot start without a rating or a speed for the Lichess database', () => {
    const c = make(PGN_BLACK, { run: () => of(result()) });
    c.applySettings({ ...c.settings(), database: 'lichess', speeds: [] });
    expect(c.canStart()).toBeFalse();
    c.applySettings({ ...c.settings(), database: 'masters' });
    expect(c.canStart()).toBeTrue();
  });

  it('selecting a hole shows the position after the missing move', () => {
    const c = make(PGN_BLACK, { run: () => of(result()) });
    const views: (HoleBoardView | null)[] = [];
    c.holeSelected.subscribe(v => views.push(v));
    c.start();

    c.select(c.result()!.holes[0]);

    expect(views[views.length - 1]!.lastMove).toEqual(['b1', 'c3']);   // davor: null beim Start
    expect(c.selectedKey()).toBe(c.keyOf(HOLE));
    expect(c.label(HOLE)).toBe('2.Nc3');
    expect(c.path(HOLE)).toBe('1.e4 c5');
  });

  it('a failed request ends the run and says so', () => {
    const c = make(PGN_BLACK, { run: () => throwError(() => new Error('down')) });
    c.start();
    expect(c.running()).toBeFalse();
    expect(c.result()!.fetchFailed).toBeTrue();
  });

  it('offers the local source only when the server has one', () => {
    expect(make(PGN_BLACK, { run: () => of(result()) }).sources()!.local).toBeFalse();
    expect(make(PGN_BLACK, { run: () => of(result()) }, WITH_LOCAL).sources()!.local).toBeTrue();
  });

  it('a remembered local source keeps only ratings and speeds the local explorer has, and asks it', () => {
    const run = jasmine.createSpy('run').and.returnValue(of(result()));
    localStorage.setItem('rookhub_explorer_settings', JSON.stringify({ source: 'local', ratings: [1200, 1800], speeds: ['bullet', 'blitz'] }));
    const c = make(PGN_BLACK, { run }, WITH_LOCAL);

    expect(c.settings().ratings).toEqual([1800]);
    expect(c.settings().speeds).toEqual(['blitz']);
    c.start();
    expect(run.calls.mostRecent().args[1].source).toBe('local');
  });

  it('a remembered local source falls back to online where there is none — without saving that', () => {
    localStorage.setItem('rookhub_explorer_settings', JSON.stringify({ source: 'local' }));
    const c = make(PGN_BLACK, { run: () => of(result()) });
    expect(c.settings().source).toBe('online');
    expect(JSON.parse(localStorage.getItem('rookhub_explorer_settings')!).source).toBe('local');
  });

  it('by default it asks the local explorer for master games', () => {
    const run = jasmine.createSpy('run').and.returnValue(of(result()));
    const c = make(PGN_BLACK, { run }, WITH_LOCAL);
    c.start();
    const req = run.calls.mostRecent().args[1];
    expect(req.source).toBe('local');
    expect(req.database).toBe('masters');
  });

  it('without a local explorer the default becomes online masters', () => {
    const run = jasmine.createSpy('run').and.returnValue(of(result()));
    const c = make(PGN_BLACK, { run });
    c.start();
    const req = run.calls.mostRecent().args[1];
    expect(req.source).toBe('online');
    expect(req.database).toBe('masters');
  });

  // b1-rk-holes-intro-lokal: der Erklärsatz nennt nur, was es bei der Auswahl gibt (kein Lichess-Limit bei „lokal“,
  // keine Elo/Tempo bei „Meister“); das Limit steht im ⓘ.
  it('wählt den Einleitungssatz nach Quelle und Datenbank', () => {
    const c = make(PGN_BLACK, { run: () => of(result()) }, WITH_LOCAL);
    expect(c.introKey()).toBe('repertoire.holes.introMasters');
    c.applySettings({ ...c.settings(), database: 'lichess' });
    expect(c.introKey()).toBe('repertoire.holes.introLocal');
    c.applySettings({ ...c.settings(), source: 'online' });
    expect(c.introKey()).toBe('repertoire.holes.intro');
  });

  it('renders the hole list', async () => {
    await TestBed.configureTestingModule({
      imports: [RepertoireHolesComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireExplorerService, useValue: { run: () => of(result()), sources: () => of(WITH_LOCAL) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireHolesComponent);
    fixture.componentRef.setInput('repertoireId', 5);
    fixture.componentRef.setInput('games', games(PGN_BLACK));
    fixture.detectChanges();

    fixture.componentInstance.start();
    fixture.detectChanges();

    const items = fixture.nativeElement.querySelectorAll('.hole');
    expect(items.length).toBe(1);
    expect(items[0].textContent).toContain('2.Nc3');
    expect(items[0].textContent).toContain('B23 Sicilian Defense: Closed');
    // Die Auswahl steht nicht mehr als Umschalter im Panel, sondern im ⚙-Dialog.
    expect(fixture.nativeElement.querySelectorAll('mat-button-toggle-group').length).toBe(0);
  });

  async function render(sources: ExplorerSources, pgn = PGN_BLACK) {
    await TestBed.configureTestingModule({
      imports: [RepertoireHolesComponent],
      providers: [
        provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: RepertoireExplorerService, useValue: { run: () => of(result()), sources: () => of(sources) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireHolesComponent);
    fixture.componentRef.setInput('repertoireId', 5);
    fixture.componentRef.setInput('games', games(pgn));
    fixture.detectChanges();
    return fixture;
  }

  // d3-rk-holes-kapitel-mit-schwarz-label
  it('Seitenanzeige als Chip oben, kein Umschalter in ihrer Zeile', async () => {
    const el: HTMLElement = (await render(WITH_LOCAL)).nativeElement;
    const chip = el.querySelector('.side-chip')!;
    expect(chip.textContent!.trim()).toBe('repertoire.holes.asBlack');
    expect(chip.closest('.row')!.querySelector('mat-button-toggle-group')).toBeNull();
  });

  it('gemischtes Repertoire: Farbwahl oben, Quelle/Datenbank/Elo nicht mehr inline', async () => {
    const el: HTMLElement = (await render(WITH_LOCAL, PGN_MIXED)).nativeElement;
    expect(el.querySelectorAll('mat-button-toggle-group').length).toBe(1);
    expect(el.querySelector('mat-form-field')).toBeNull();
    expect(el.querySelector('.chip')).toBeNull();
  });

  it('zeigt die geltende Auswahl als eine Zeile mit ⚙-Knopf (Vorgabe lokal + Meister)', async () => {
    const el: HTMLElement = (await render(WITH_LOCAL)).nativeElement;
    const summary = el.querySelector('[data-testid="holes-summary"]')!.textContent!.replace(/\s+/g, ' ');
    expect(summary).toContain('repertoire.holes.sourceLocal · repertoire.holes.dbMasters · repertoire.holes.summary.mastersElo');
    expect(summary).toContain('repertoire.holes.summary.threshold');
    const btn = el.querySelector('button.settings-btn')!;
    expect(btn.getAttribute('aria-label')).toBe('repertoire.holes.settings.title');
    expect(btn.textContent!.trim()).toBe('settings');
  });

  it('die Zusammenfassung nennt bei Lichess-Partien Elo und Tempo', async () => {
    localStorage.setItem('rookhub_explorer_settings', JSON.stringify({
      source: 'online', database: 'lichess', ratings: [1800, 2000], speeds: ['blitz', 'rapid'], thresholdPercent: 1,
    }));
    const el: HTMLElement = (await render(ONLINE_ONLY)).nativeElement;
    const summary = el.querySelector('[data-testid="holes-summary"]')!.textContent!.replace(/\s+/g, ' ');
    expect(summary).not.toContain('repertoire.holes.sourceOnline');   // ohne lokalen Explorer keine Wahl → keine Quelle
    expect(summary).toContain('repertoire.holes.dbLichess · repertoire.holes.summary.elo · repertoire.holes.speed.blitz, repertoire.holes.speed.rapid');
  });
});
