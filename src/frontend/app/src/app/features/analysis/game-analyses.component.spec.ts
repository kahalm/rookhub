import { AuthService } from '../../core/auth.service';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { GameAnalysesComponent } from './game-analyses.component';
import { SnackbarService } from '../../core/snackbar.service';
import { GameAnalysis } from './game-analysis.service';
import { parseColor, resolveColor } from '../../testing/contrast';
import { clickCenter, clickFreeSpot, expectWholeTileClickable, recordNavigation } from '../../testing/tile-hit';

function analysis(over: Partial<GameAnalysis> = {}): GameAnalysis {
  return {
    id: 1, title: 'A – B', white: 'A', black: 'B', result: '1-0', event: null,
    targetDepth: 30, multiPv: 5, engineId: 'eei_x', status: 'running',
    plyCount: 40, analyzedPlies: 10, lastError: null, isPublic: false, annotated: false,
    createdAt: '2026-09-05T10:00:00Z', finishedAt: null, ...over,
  };
}

describe('GameAnalysesComponent', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GameAnalysesComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  /** Das Tempo holt die Seite bei JEDEM Abruf mit; fuer die meisten Tests ist es Beiwerk. */
  function drainThroughput(perMinute = 0, etaMinutes: number | null = null, runningEngines = 0, nodesPerSecond = 0,
                           maxRunningEngines24h = 0, maxNodesPerSecond24h = 0) {
    http.match('/api/game-analyses/throughput').forEach(r => r.flush({
      perMinute, analyzedInWindow: 0, windowMinutes: 0, remaining: 0, etaMinutes, runningEngines, nodesPerSecond,
      maxRunningEngines24h, maxNodesPerSecond24h,
    }));
  }

  afterEach(() => {
    drainThroughput();
    http.verify();
  });

  // Ganze Karte klickbar (DESIGN 5.2): die Fläche gehört dem Titel-Link; Neu starten und Löschen bleiben eigene Ziele.
  it('Karte als Ganzes klickbar: Fläche → Analyse öffnen; Neu starten und Löschen lösen nur sich selbst aus', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ id: 7, status: 'done', analyzedPlies: 40 })]);
    drainThroughput();
    fixture.detectChanges();
    const went = recordNavigation();
    const restart = spyOn(fixture.componentInstance, 'restart');
    const remove = spyOn(fixture.componentInstance, 'remove');
    const card = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('mat-card.ga')!;
    const title = card.querySelector<HTMLElement>('a.ga-title')!;
    expectWholeTileClickable(card, title);
    clickFreeSpot(card, title);
    clickCenter(card.querySelector('.ga-foot')!);
    expect(went()).toEqual(['/analysis/games/7', '/analysis/games/7']);
    const [again, del] = Array.from(card.querySelectorAll<HTMLElement>('.ga-actions button'));
    clickCenter(again);
    clickCenter(del);
    expect(restart).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(went().length).toBe(2);
  });

  it('Status-Abzeichen wie bei den Aufträgen (Fläche statt Rahmen, Info-Farbe); Fußzeile mit rh-dots ohne Text-Punkt', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ status: 'done', lastError: 'Engine weg' })]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el);
    try {
      const chip = getComputedStyle(el.querySelector('.chip')!);
      expect(chip.borderTopStyle).toBe('none');
      expect(chip.textTransform).toBe('uppercase');
      expect(parseColor(chip.backgroundColor)[3]).toBeGreaterThan(0);
      expect(parseColor(chip.color)).toEqual(resolveColor('var(--rh-info)'));
      const foot = el.querySelector('.ga-foot')!;
      expect(foot.classList).toContain('rh-dots');
      expect(Array.from(foot.children).map(c => c.textContent!.trim())).toEqual(['gameAnalysis.progress', '1–0', 'Engine weg']);
    } finally { el.remove(); }
  });

  it('zeigt den Fortschritt je Partie in Prozent', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ analyzedPlies: 10, plyCount: 40 })]);

    expect(fixture.componentInstance.percent(fixture.componentInstance.analyses[0])).toBe(25);
  });

  it('pollt NUR solange eine Partie offen ist', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ status: 'running' })]);
    expect(fixture.componentInstance.hasOpen()).toBeTrue();

    fixture.componentInstance.analyses = [analysis({ status: 'done' })];
    // Eine abgeschlossene Liste erzeugt keinen Verkehr mehr — sonst pollt die Seite ewig.
    expect(fixture.componentInstance.hasOpen()).toBeFalse();
  });

  it('meldet einen Startfehler mit der Server-Begruendung', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);

    fixture.componentInstance.pgn = '1. e4 e5';
    fixture.componentInstance.create();
    const req = http.expectOne(r => r.method === 'POST' && r.url === '/api/game-analyses');
    expect(req.request.body.targetDepth).toBe(30);
    // Der Nutzer hat gerade geklickt → keine stille Fehlerbehandlung.
    req.flush({ message: 'Keine Hintergrund-Engine konfiguriert' }, { status: 400, statusText: 'Bad Request' });
    expect(fixture.componentInstance.creating).toBeFalse();
    expect(fixture.componentInstance.pgn).toBe('1. e4 e5');   // Eingabe bleibt erhalten
  });

  it('nimmt die neue Analyse ohne Neuladen in die Liste', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);

    fixture.componentInstance.pgn = '1. e4 e5';
    fixture.componentInstance.create();
    http.expectOne({ method: 'POST', url: '/api/game-analyses' }).flush(analysis({ id: 7, status: 'pending' }));

    expect(fixture.componentInstance.analyses.map(a => a.id)).toEqual([7]);
    expect(fixture.componentInstance.pgn).toBe('');
  });

  /** „Mit lc0 …": Knoten-Analyse anlegen, auf Wunsch danach die Tiefen-Analyse derselben Partie. */
  function openWith(result: unknown, fixture: ReturnType<typeof TestBed.createComponent<GameAnalysesComponent>>) {
    const c = fixture.componentInstance as any;
    c.dialog = { open: jasmine.createSpy('open').and.returnValue({ afterClosed: () => of(result) }) };
    c.pgn = '1. e4 e5';
    c.openNodesDialog();
    http.expectOne('/api/engine/external').flush({
      hasCredentials: true, tokenInvalid: false, backgroundEngineIds: ['rhe_lc'],
      engines: [{ id: 'rhe_lc', name: 'Lc0' }, { id: 'eei_other', name: 'Nicht im Hintergrund' }],
    });
    return c.dialog.open as jasmine.Spy;
  }

  it('lc0-Dialog bietet nur die Hintergrund-Engines an', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);
    const open = openWith(null, fixture);
    expect(open.calls.mostRecent().args[1].data.engines).toEqual([{ id: 'rhe_lc', name: 'Lc0' }]);
    expect(open.calls.mostRecent().args[1].data.depth).toBe(30);
  });

  it('lc0-Dialog: legt Knoten- und Tiefen-Analyse an, die Knoten-Analyse zuerst', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);
    openWith({ engineId: 'rhe_lc', nodes: 50_000, multiPv: 3, alsoDepth: true }, fixture);

    http.expectOne(r => r.method === 'POST' && r.url === '/api/game-analyses'
      && r.body.engineId === 'rhe_lc' && r.body.targetNodes === 50_000 && r.body.multiPv === 3 && r.body.targetDepth === undefined)
      .flush(analysis({ id: 11, engineId: 'rhe_lc', targetNodes: 50_000, status: 'pending' }));
    http.expectOne(r => r.method === 'POST' && r.url === '/api/game-analyses'
      && r.body.targetDepth === 30 && r.body.engineId === undefined && r.body.targetNodes === undefined)
      .flush(analysis({ id: 12, status: 'pending' }));

    expect(fixture.componentInstance.analyses.map(a => a.id)).toEqual([12, 11]);
    expect(fixture.componentInstance.pgn).toBe('');
    expect(fixture.componentInstance.creating).toBeFalse();
  });

  it('lc0-Dialog: scheitert nur die Tiefen-Analyse, Teil-Erfolg melden und Formular schließen — kein Doppel-Anlegen (F2-022)', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
    const c = fixture.componentInstance;
    c.formOpen = true;
    openWith({ engineId: 'rhe_lc', nodes: 50_000, multiPv: 3, alsoDepth: true }, fixture);
    http.expectOne(r => r.method === 'POST' && r.body.engineId === 'rhe_lc')
      .flush(analysis({ id: 11, engineId: 'rhe_lc', targetNodes: 50_000, status: 'pending' }));
    http.expectOne(r => r.method === 'POST' && r.body.targetDepth === 30)
      .flush({ message: 'quota', code: 'nope_unknown' }, { status: 400, statusText: 'Bad Request' });
    expect(c.analyses.map(a => a.id)).toEqual([11]);
    expect(c.formOpen).toBeFalse();
    expect(c.pgn).toBe('');
    expect(c.creating).toBeFalse();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.calls.mostRecent().args[0]).toContain('gameAnalysis.nodes.depthFailed');
  });

  it('Startfehler mit Code: übersetzter apiErrors-Text statt Rohtext (F2-021)', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);
    TestBed.inject(TranslateService).setTranslation('en', { apiErrors: { rate_limited: 'Slow down, please.' } }, true);
    TestBed.inject(TranslateService).use('en');
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');
    fixture.componentInstance.pgn = '1. e4 e5';
    fixture.componentInstance.create();
    http.expectOne(r => r.method === 'POST').flush({ message: 'Too many requests', code: 'rate_limited' }, { status: 429, statusText: 'Too Many' });
    expect(warn).toHaveBeenCalledOnceWith('Slow down, please.');
  });

  it('lc0-Dialog ohne Stockfish-Haken: nur die Knoten-Analyse', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);
    openWith({ engineId: 'rhe_lc', nodes: 25_000, multiPv: 2, alsoDepth: false }, fixture);

    http.expectOne({ method: 'POST', url: '/api/game-analyses' })
      .flush(analysis({ id: 11, engineId: 'rhe_lc', targetNodes: 25_000, status: 'pending' }));
    http.expectNone(r => r.method === 'POST' && r.url === '/api/game-analyses');
    expect(fixture.componentInstance.analyses.length).toBe(1);
  });

  it('lc0-Dialog abgebrochen: nichts wird angelegt', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);
    openWith(null, fixture);
    http.expectNone(r => r.method === 'POST');
    expect(fixture.componentInstance.pgn).toBe('1. e4 e5');
  });

  // v1-rk-plural-1-varianten + v1-rk-analysis-pgn-placeholder-title: „1 Linie" statt „1 Linien", kein „? – ?".
  it('zeigt bei einer Linie die Einzahl und statt „? – ?" „Ohne Titel"', () => {
    const t = TestBed.inject(TranslateService);
    t.setTranslation('de', { gameAnalysis: {
      depthLines: 'Tiefe {{depth}} · {{lines}} Linien', depthLinesOne: 'Tiefe {{depth}} · 1 Linie',
      untitled: 'Ohne Titel', noName: 'ohne Name',
    } });
    t.use('de');
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([
      analysis({ id: 1, title: '? – ?', multiPv: 1, targetDepth: 20 }),
      analysis({ id: 2, title: 'kahalm – ?', multiPv: 3, targetDepth: 20 }),
    ]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const titles = Array.from(el.querySelectorAll('.ga-title')).map(x => x.textContent!.trim());
    expect(titles).toEqual(['Ohne Titel', 'kahalm – ohne Name']);
    const heads = Array.from(el.querySelectorAll('.ga-head')).map(x => x.textContent!);
    expect(heads[0]).toContain('Tiefe 20 · 1 Linie');
    expect(heads[0]).not.toContain('Linien');
    expect(heads[1]).toContain('Tiefe 20 · 3 Linien');
  });

  // v1-rk-analysis-jobs-percent-wrap (Nachrunde): am Handy bleibt der Papierkorb rechts in der ersten Zeile,
  // auch wenn Titel/Status/Tiefe umbrechen müssen.
  it('hält am Handy beide Knöpfe der Karte rechts in der ersten Zeile', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = '366px';
    document.body.appendChild(host);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([
      analysis({ id: 1, title: 'Ein ziemlich langer Partietitel – noch ein langer Name', multiPv: 1, targetDepth: 20 }),
    ]);
    fixture.detectChanges();
    try {
      const head = host.querySelector('.ga-head') as HTMLElement;
      const buttons = Array.from(head.querySelectorAll('.ga-actions button')) as HTMLElement[];
      expect(buttons.length).toBe(2);
      const [r, d] = buttons.map(b => b.getBoundingClientRect());
      const headBox = head.getBoundingClientRect();
      // gleiche Zeile, oben im Kopf, rechts am Rand
      expect(Math.abs(r.top - d.top)).toBeLessThan(2);
      expect(d.top - headBox.top).toBeLessThan(4);
      expect(headBox.right - d.right).toBeLessThan(2);
      // der Titel bricht in sich um statt die Knöpfe zu verdrängen (Titel mehrzeilig, Knöpfe trotzdem oben)
      const main = head.querySelector('.ga-main') as HTMLElement;
      expect((head.querySelector('.ga-title') as HTMLElement).getBoundingClientRect().height).toBeGreaterThan(r.height);
      const actions = head.querySelector('.ga-actions') as HTMLElement;
      expect(main.getBoundingClientRect().right).toBeLessThanOrEqual(actions.getBoundingClientRect().left + 1);
    } finally {
      host.remove();
    }
  });

  // v1-rk-analysis-jobs-disabled-no-reason: gesperrte Knöpfe sagen sichtbar, warum.
  it('nennt unter den gesperrten Knöpfen den Grund, solange kein PGN eingefügt ist', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.new-card .reason')?.textContent).toContain('gameAnalysis.pgnFirst');
    fixture.componentInstance.pgn = '1. e4 e5';
    fixture.detectChanges();
    expect(el.querySelector('.new-card .reason')).toBeNull();
  });

  it('zeigt bei einer Knoten-Analyse den Engine-Namen und die Knoten statt der Tiefe', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    (fixture.componentInstance as any).isAdmin = true;
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true')
      .flush([analysis({ engineId: 'rhe_lc', targetNodes: 50_000 })]);
    http.expectOne('/api/engine/external').flush({
      hasCredentials: true, tokenInvalid: false, backgroundEngineIds: ['rhe_lc'], engines: [{ id: 'rhe_lc', name: 'Lc0' }],
    });
    expect(fixture.componentInstance.engineName('rhe_lc')).toBe('Lc0');
    expect(fixture.componentInstance.engineName(null)).toBeNull();
  });

  /**
   * Eine gescheiterte (bzw. zurueckgestellte) Analyse kommt nie voran. Zaehlte sie im
   * Gesamtbalken mit, stuende der still, obwohl die Engine arbeitet — genau so gemeldet
   * am 2026-09-10. Sichtbar bleibt sie trotzdem: die Zahl steht daneben.
   */
  it('der Gesamtfortschritt laesst gescheiterte Partien draussen', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([
      analysis({ id: 1, status: 'running', plyCount: 100, analyzedPlies: 50 }),
      analysis({ id: 2, status: 'failed', plyCount: 900, analyzedPlies: 0 }),
    ]);
    fixture.detectChanges();

    const c = fixture.componentInstance;
    expect(c.totalPlies).withContext('nur die laufende Partie').toBe(100);
    expect(c.analyzedPlies).toBe(50);
    expect(c.overallPercent).withContext('nicht 5 %').toBe(50);
    expect(c.failedCount).toBe(1);
  });

  /**
   * Der Balken bewegt sich bei tausend Stellungen um Bruchteile eines Prozents und sieht aus, als
   * stuende er. Die Rate beantwortet die eigentliche Frage — aber erst, wenn genug Zeit zwischen
   * den Proben liegt; aus zwei Abrufen im Sekundenabstand laesst sich nichts hochrechnen.
   */
  /** Der Knopf gegen die Sackgasse: ein Auftrag klebt an seiner Engine und wechselt nie von
   *  selbst. Der Server verwirft die alten Auftraege und legt sie neu an. */
  it('stoesst eine Partie neu an und uebernimmt den zurueckgemeldeten Stand', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ id: 5, status: 'failed', analyzedPlies: 30 })]);

    fixture.componentInstance.restart(fixture.componentInstance.analyses[0]);
    const req = http.expectOne(r => r.method === 'POST' && r.url === '/api/game-analyses/5/restart');
    req.flush(analysis({ id: 5, status: 'pending', analyzedPlies: 30, lastError: null }));

    expect(fixture.componentInstance.analyses[0].status).toBe('pending');
    expect(fixture.componentInstance.restarting).toBeNull();
  });

  /** Der Muelleimer steht direkt neben „Neu anstossen"; der Server nimmt alle gerechneten Stellungen
   *  und alle Punktepartie-Durchlaeufe darauf mit (Codereview W3 F4-001). Ohne Ja kein DELETE. */
  it('loescht erst nach Rueckfrage — abgelehnt geht kein DELETE raus', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ id: 5, title: 'A – B' })]);
    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(false));

    fixture.componentInstance.remove(fixture.componentInstance.analyses[0]);

    expect(ask).toHaveBeenCalledWith('gameAnalysis.deleteConfirm', { title: 'A – B' }, { confirm: 'common.delete' });
    http.expectNone(r => r.method === 'DELETE');
    expect(fixture.componentInstance.analyses.length).toBe(1);
  });

  it('loescht nach Zustimmung und nimmt die Partie aus der Liste', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ id: 5 }), analysis({ id: 6 })]);
    spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(true));

    fixture.componentInstance.remove(fixture.componentInstance.analyses[0]);
    http.expectOne({ method: 'DELETE', url: '/api/game-analyses/5' }).flush(null);

    expect(fixture.componentInstance.analyses.map(a => a.id)).toEqual([6]);
  });

  it('warnt bei einer oeffentlichen Partie, dass fremde Durchlaeufe mitgehen', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ id: 5, title: null, isPublic: true })]);
    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(false));

    fixture.componentInstance.remove(fixture.componentInstance.analyses[0]);

    expect(ask).toHaveBeenCalledWith('gameAnalysis.deleteConfirmPublic', { title: 'gameAnalysis.untitled' }, { confirm: 'common.delete' });
    http.expectNone(r => r.method === 'DELETE');
  });

  it('gibt den Knopf nach einem Fehlschlag wieder frei', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ id: 5 })]);

    fixture.componentInstance.restart(fixture.componentInstance.analyses[0]);
    http.expectOne('/api/game-analyses/5/restart')
      .flush({ message: 'nope' }, { status: 500, statusText: 'Server Error' });

    expect(fixture.componentInstance.restarting).toBeNull();
  });

  /** Das Tempo kommt aus der HISTORIE: es steht mit dem ersten Abruf da, statt erst nach einer
   *  Minute offener Seite — und ueberlebt damit einen geschlossenen Reiter. */
  it('zeigt das Tempo sofort, ohne eigene Proben', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ analyzedPlies: 10, plyCount: 40 })]);
    drainThroughput(2.5, 90);

    expect(fixture.componentInstance.rate).toEqual({ perMinute: '2.5', eta: '1 h 30 min' });
  });

  it('zeigt kein Tempo, wenn der Server keines kennt', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis()]);
    drainThroughput(0);

    expect(fixture.componentInstance.rate).toBeNull();
  });
  it('zeigt laufende Engines und ihr Tempo neben den Stellungen je Minute', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ status: 'running', analyzedPlies: 28, plyCount: 47 })]);
    drainThroughput(1.9, 10, 5, 23_456_000);
    fixture.detectChanges();

    const engines = fixture.componentInstance.engines;
    expect(engines?.count).toBe(5);
    expect(engines?.nps).toMatch(/^23.456 kN\/s$/);
    const line = (fixture.nativeElement as HTMLElement).querySelector('.overall .muted')?.textContent ?? '';
    expect(line).toContain('gameAnalysis.engines');
    expect(line).toContain('kN/s');
  });

  it('laesst die Engines weg, solange keine rechnet', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis()]);
    drainThroughput(2.5, 90, 0, 0);

    expect(fixture.componentInstance.engines).toBeNull();
  });

  it('nennt die Engines ohne Tempo, solange noch keine Zeile mit Tempo kam', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis()]);
    drainThroughput(0, null, 3, 0);

    expect(fixture.componentInstance.engines).toEqual({ count: 3, nps: null });
  });

  // Die Spitze der letzten 24 h (0.543.0): am Schwanz einer Partie rechnet oft nur noch eine Engine —
  // „engines: 1 · 1 164 kN/s" allein sah wie ein Ausfall aus.
  it('zeigt die Spitze der letzten 24 h, wenn gerade weniger rechnet', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ status: 'running', analyzedPlies: 28, plyCount: 47 })]);
    drainThroughput(39, 3, 1, 1_164_000, 16, 17_900_000);
    fixture.detectChanges();

    expect(fixture.componentInstance.peak?.engines).toBe(16);
    expect(fixture.componentInstance.peak?.nps).toMatch(/^17.900 kN\/s$/);   // Tausendertrenner je Locale
    const line = (fixture.nativeElement as HTMLElement).querySelector('.overall .muted')?.textContent ?? '';
    expect(line).toContain('gameAnalysis.peak');
  });

  it('laesst die Spitze weg, wenn der Stand von jetzt die Spitze IST', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ status: 'running', analyzedPlies: 28, plyCount: 47 })]);
    drainThroughput(39, 3, 16, 17_900_000, 16, 17_900_000);
    fixture.detectChanges();

    expect(fixture.componentInstance.peak).toBeNull();
    const line = (fixture.nativeElement as HTMLElement).querySelector('.overall .muted')?.textContent ?? '';
    expect(line).not.toContain('gameAnalysis.peak');
  });

  it('zeigt die Spitze auch, wenn gerade gar nichts rechnet', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ status: 'running', analyzedPlies: 28, plyCount: 47 })]);
    drainThroughput(0, null, 0, 0, 12, 13_000_000);
    fixture.detectChanges();

    expect(fixture.componentInstance.engines).toBeNull();
    expect(fixture.componentInstance.peak?.engines).toBe(12);
    expect(fixture.componentInstance.peak?.nps).toMatch(/^13.000 kN\/s$/);
  });

  it('kennt keine Spitze, solange nichts aufgezeichnet ist (frisch gestartete API)', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis()]);
    drainThroughput(2.5, 90, 0, 0, 0, 0);

    expect(fixture.componentInstance.peak).toBeNull();
  });

  // a1-rk-partie-analysen-vorlauf: mit Analysen ist das Formular zugeklappt, die Liste steht über der Falz.
  it('klappt das Einwurf-Formular zu, sobald Analysen da sind, und öffnet es über „Partie einwerfen“', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis()]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.new-card')).withContext('zugeklappt').toBeNull();
    const add = el.querySelector('.header-actions .add-btn') as HTMLButtonElement;
    expect(add?.textContent).toContain('gameAnalysis.addGame');
    // Hauptknopf zuletzt (rechts) in der Kopfzeile
    expect(el.querySelector('.header-actions')!.lastElementChild).toBe(add);
    add.click();
    fixture.detectChanges();
    expect(el.querySelector('.new-card')).not.toBeNull();
    expect(el.querySelector('.header-actions .add-btn')).toBeNull();
    expect(el.querySelector('.new-card textarea')!.hasAttribute('cdkTextareaAutosize')
      || el.querySelector('.new-card textarea')!.classList.contains('cdk-textarea-autosize')).toBeTrue();
    (el.querySelector('.new-card .cancel-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.new-card')).toBeNull();
  });

  it('lässt das Formular im Leerzustand offen — ohne „Partie einwerfen“ und ohne Abbrechen', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.new-card')).not.toBeNull();
    expect(el.querySelector('.add-btn')).toBeNull();
    expect(el.querySelector('.cancel-btn')).toBeNull();
  });

  it('klappt nach dem Start einer Analyse wieder zu', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ id: 3, status: 'done' })]);
    const c = fixture.componentInstance;
    c.formOpen = true;
    c.pgn = '1. e4 e5';
    c.create();
    http.expectOne({ method: 'POST', url: '/api/game-analyses' }).flush(analysis({ id: 7, status: 'pending' }));
    expect(c.formOpen).toBeFalse();
    expect(c.showForm).toBeFalse();
  });

  // a1-rk-ga-intro-zeile: ein Satz, ≤ 75 Zeichen breit; der Rest im ⓘ am Titel.
  it('kürzt die Einleitung auf einen Satz (Rest im ⓘ) und begrenzt sie auf 75ch', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1 app-help-hint')).not.toBeNull();
    const css = ((GameAnalysesComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s/g, '');
    expect(css).toMatch(/\.intro(\[[^\]]*\])?\{[^}]*max-width:75ch/);
  });

  // Falz-Runde 16.10.: ohne Analysen steht der Leerhinweis VOR dem Formular, die Einleitung im Formular.
  it('ohne Analysen: Leerhinweis vor dem Einwurf-Formular, Einleitung in dessen Karte', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const empty = el.querySelector('.empty-card .empty-state')!;
    const form = el.querySelector('.new-card')!;
    expect(empty).not.toBeNull();
    expect(empty.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(form.querySelector('.intro')).not.toBeNull();
    expect(el.querySelectorAll('.intro').length).toBe(1);
  });

  // d3-rk-ladefehler-endlos-spinner: ein gescheitertes Laden sah wie „noch keine Analysen" aus (Snackbar + Leerhinweis).
  it('Ladefehler: app-load-error statt Leerhinweis und Formular, „Erneut versuchen" lädt neu', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush(null, { status: 502, statusText: 'Bad Gateway' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector('.empty-card')).toBeNull();
    expect(el.querySelector('.new-card')).toBeNull();
    expect(el.querySelector('.add-btn')).toBeNull();

    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelector('.empty-card')).not.toBeNull();
  });

  it('mit Analysen und zugeklapptem Formular: keine sichtbare Einleitung über der Liste (steht im ⓘ)', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ id: 3, status: 'done' })]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.intro')).toBeNull();
    expect(el.querySelector('.empty-card')).toBeNull();
    expect(el.querySelector('mat-card.ga')).not.toBeNull();
  });

  // b1-rk-h1-uneinheitlich: der Seitentitel war auf 1.5rem verkleinert — die Geschwisterseiten nutzen das Material-h1.
  it('setzt keine eigene Titelgröße (Material-h1 wie Analyse, Katalog, Statistik)', () => {
    const css = ((GameAnalysesComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s/g, '');
    const h1 = /(?:^|[}])h1(\[[^\]]*\])?\{([^}]*)\}/.exec(css);
    expect(h1).withContext('h1-Regel').not.toBeNull();
    expect(h1![2]).not.toMatch(/font/);
  });

  // a1-rk-ga-grund-abseits: ohne Admin-Tiefenfeld stand „Analyse starten“ links, der Grund rechts am anderen Rand.
  it('stellt „Analyse starten“ auch ohne Tiefenfeld rechts über den Grund', () => {
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = '800px';
    document.body.appendChild(host);
    fixture.detectChanges();
    http.expectOne('/api/game-analyses?includeSavedGames=true').flush([]);
    fixture.detectChanges();
    try {
      expect(fixture.componentInstance.isAdmin).toBeFalse();
      const row = host.querySelector('.new-row') as HTMLElement;
      const start = row.querySelector('button') as HTMLElement;
      expect(row.getBoundingClientRect().right - start.getBoundingClientRect().right).toBeLessThan(2);
      expect(getComputedStyle(host.querySelector('.reason')!).textAlign).toBe('right');
    } finally {
      host.remove();
    }
  });

  it('Admin: Nebenknopf vor dem Hauptknopf, beide in einer Zeile rechts', () => {
    spyOnProperty(TestBed.inject(AuthService), 'isAdmin').and.returnValue(true);
    const fixture = TestBed.createComponent(GameAnalysesComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = '788px';
    document.body.appendChild(host);
    try {
      fixture.detectChanges();
      http.expectOne('/api/game-analyses?includeSavedGames=true').flush([analysis({ status: 'done' })]);
      fixture.componentInstance.formOpen = true;
      fixture.detectChanges();
      const buttons = Array.from(host.querySelectorAll<HTMLElement>('.new-actions button'));
      expect(buttons.map(b => b.className.match(/cancel-btn|nodes-btn/)?.[0] ?? 'start')).toEqual(['cancel-btn', 'nodes-btn', 'start']);
      expect(new Set(buttons.map(b => Math.round(b.getBoundingClientRect().top))).size).toBe(1);
      const row = host.querySelector('.new-row')!.getBoundingClientRect();
      expect(row.right - buttons[2].getBoundingClientRect().right).toBeLessThan(2);
    } finally { host.remove(); }
  });

  // a1-rk-ga-meta-umbruch: am Handy eigene linksbündige Zeile, erst ab 600 px rechts.
  it('setzt die Meta der Karte am Handy als eigene linksbündige Zeile', () => {
    const css = ((GameAnalysesComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s/g, '');
    expect(css).toMatch(/@media\(min-width:600px\)\{\.ga-meta(\[[^\]]*\])?\{margin-left:auto/);
    expect(css).toMatch(/@media\(max-width:599\.98px\)\{\.ga-meta(\[[^\]]*\])?\{flex-basis:100%/);
    // außerhalb der Media-Queries kein margin-left:auto mehr auf .ga-meta
    expect(css.replace(/@media[^{]*\{[^{}]*\{[^}]*\}\s*\}/g, '')).not.toMatch(/\.ga-meta(\[[^\]]*\])?\{margin-left:auto/);
  });
});
