import { DEFAULT_LEARN_SETTINGS, LEARN_SETTINGS_KEY, saveLearnSettings } from './repertoire-learn-settings';
import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { EMPTY, Observable, of, throwError } from 'rxjs';
import { RepertoireTrainerComponent } from './repertoire-trainer.component';
import { LineStateDto, RepertoireMeta, RepertoireTrainingService } from './repertoire-training.service';
import { RepertoireExplorerService, DEFAULT_EXPLORER_SETTINGS } from './repertoire-explorer.service';
import { StockfishService } from '../puzzles/stockfish.service';
import { lineKeyFromSans } from './repertoire-line-key.util';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { REPERTOIRE_OFFLINE_PREFIX } from '../../core/offline.service';
import { parsePgnText } from '../../shared/pgn-viewer/pgn-parser';

/** „Linien wiederholen" (`?position=`), gerendert. */
describe('RepertoireTrainerComponent (gerendert, Stellungsfilter)', () => {
  // Zeitgesteuertes Vorführen; das Lesen im eigenen Tempo prüft repertoire-learn-settings.spec.ts.
  beforeEach(() => saveLearnSettings({ ...DEFAULT_LEARN_SETTINGS, read: false }));
  afterEach(() => localStorage.removeItem(LEARN_SETTINGS_KEY));
  // Drei Linien über 1. e4 e5 2. Nf3 (die dritte per Zugumstellung), eine pausierte dazu, eine ohne die Stellung.
  const LINES = [
    ['e4', 'e5', 'Nf3', 'Nc6'], ['e4', 'e5', 'Nf3', 'd6'], ['Nf3', 'e5', 'e4', 'Nf6'], ['e4', 'e5', 'Nf3', 'f5'], ['d4', 'd5'],
  ];
  const PGN = LINES.map(l => `[Event "Rep"]\n[White "x"]\n[Black "Chapter A"]\n\n1. ${l[0]} ${l[1]}`
    + (l.length > 2 ? ` 2. ${l[2]} ${l[3]}` : '') + ' *\n').join('\n');
  const KEYS = LINES.map(lineKeyFromSans);
  const AFTER_NF3 = parsePgnText(PGN)[0].fens[3];

  const state = (lineKey: string, dueAt: string, paused = false): LineStateDto =>
    ({ lineKey, level: 1, reps: 1, lapses: 0, dueAt, lastReviewedAt: null, inPool: true, paused });
  const PAST = '2000-01-01T00:00:00Z', FUTURE = '2999-01-01T00:00:00Z';
  // 0 fällig, 1 nicht fällig, 2 nie gelernt, 3 pausiert (und fällig), 4 fällig, aber ohne die Stellung.
  const STATES = [state(KEYS[0], PAST), state(KEYS[1], FUTURE), state(KEYS[3], PAST, true), state(KEYS[4], PAST)];

  let fixture: ComponentFixture<RepertoireTrainerComponent> | undefined;
  let reviewed: string[];

  beforeEach(() => {
    reviewed = [];
    localStorage.setItem('rookhub_rep_train_chaptercolor_1', JSON.stringify({ 'Chapter A': 'w' }));
  });
  afterEach(() => {
    fixture?.destroy();
    fixture = undefined;
    localStorage.removeItem('rookhub_rep_train_chaptercolor_1');
    localStorage.removeItem(REPERTOIRE_OFFLINE_PREFIX + '1');
    localStorage.removeItem(REPERTOIRE_OFFLINE_PREFIX + '7');
    localStorage.removeItem(REPERTOIRE_OFFLINE_PREFIX + '8');
  });

  function training(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      getPgn: () => of(PGN), getLineStates: () => of(STATES), getChessableMisses: () => of({}),
      getRepertoireMeta: () => of({ name: 'Kurs', opponent: null }),
      reviewLine: (_id: number, req: { lineKey: string }) => { reviewed.push(req.lineKey); return of(state(req.lineKey, FUTURE)); },
      ...over,
    };
  }

  const providers = (service: Record<string, unknown>) => [
    provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
    { provide: RepertoireTrainingService, useValue: service },
    { provide: StockfishService, useValue: { init: () => Promise.resolve(), getEval: () => Promise.resolve('') } },
    { provide: RepertoireExplorerService, useValue: { run: () => EMPTY, effectiveSettings: () => of(DEFAULT_EXPLORER_SETTINGS) } },
  ];

  async function render(query: Record<string, string>, service = training()): Promise<HTMLElement> {
    await TestBed.configureTestingModule({
      imports: [RepertoireTrainerComponent],
      providers: [
        { provide: OfflineQueueService, useValue: { enqueue: () => true } },   // der echte Dienst hält whenStable() 4 s auf
        provideRouter([]), ...providers(service),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '1' }), queryParamMap: convertToParamMap(query) } } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(RepertoireTrainerComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const trainer = () => fixture!.componentInstance;
  const queueKeys = () => trainer().queue.map(l => trainer().lineKeyOf(l));
  const click = (el: HTMLElement, sel: string) => { (el.querySelector(sel) as HTMLElement).click(); fixture!.detectChanges(); };
  const skipAll = () => { while (trainer().canSkip) trainer().skipLine(); fixture!.detectChanges(); };

  it('bringt alle Linien durch die Stellung (auch nicht fällige und nie gelernte, pausierte nie), fällige zuerst', async () => {
    const el = await render({ position: AFTER_NF3, color: 'w' });
    expect(queueKeys()[0]).toBe(KEYS[0]);
    expect(queueKeys().sort()).toEqual([KEYS[0], KEYS[1], KEYS[2]].sort());
    expect(el.querySelector('.position-title')).not.toBeNull();
    expect(el.querySelector('.position-clear')).not.toBeNull();
    expect(TestBed.inject(HttpTestingController).match(() => true)).toEqual([]);
  });

  it('„nur fällige" filtert die Warteschlange und zurück', async () => {
    const el = await render({ position: AFTER_NF3 });
    click(el, '.due-only');
    expect(queueKeys()).toEqual([KEYS[0]]);
    expect(el.querySelector('.due-only')!.getAttribute('aria-pressed')).toBe('true');
    click(el, '.due-only');
    expect(queueKeys().length).toBe(3);
  });

  it('ohne fällige Linie fehlt der Umschalter', async () => {
    const el = await render({ position: AFTER_NF3 }, training({ getLineStates: () => of([]) }));
    expect(queueKeys().length).toBe(4);
    expect(el.querySelector('.due-only')).toBeNull();
  });

  it('wertet die ganze Linie am selben Endpunkt wie ohne Filter', async () => {
    await render({ position: AFTER_NF3 });
    jasmine.clock().install();
    try {
      const line = trainer().queue[0];
      for (const i of [0, 2]) {
        trainer().onMove({ orig: line.moves[i].from as never, dest: line.moves[i].to as never });
        jasmine.clock().tick(10_000);
      }
    } finally { jasmine.clock().uninstall(); }
    expect(reviewed).toEqual([KEYS[0]]);
  });

  it('Lernen: eine schon gelernte Linie behält ihre Karte, nur die neue kommt in den Pool', async () => {
    const promoted: string[] = [];
    await render({ position: AFTER_NF3, mode: 'learn' }, training({
      getLineStates: () => of(STATES.map(s => ({ ...s, lastReviewedAt: PAST }))),
      promote: (_id: number, keys: string[]) => { promoted.push(...keys); return of({}); },
    }));
    expect(queueKeys().sort()).toEqual([KEYS[0], KEYS[1], KEYS[2]].sort());
    jasmine.clock().install();
    try {
      trainer().restart();
      for (let n = 0; n < 200 && trainer().phase !== 'DONE'; n++) {
        if (trainer().phase === 'LINE_DONE') trainer().session.continueLine();
        else if (trainer().isPlayable) {
          const move = trainer().queue[trainer().qIndex].moves[trainer().session.currentPly];
          trainer().onMove({ orig: move.from as never, dest: move.to as never });
        }
        jasmine.clock().tick(10_000);
      }
    } finally { jasmine.clock().uninstall(); }
    expect(trainer().phase).toBe('DONE');
    expect(promoted).toEqual([KEYS[2]]);
  });

  it('geht einem gespeicherten Gegner vor (keine Reihung geholt)', async () => {
    const meta = { name: 'Prep', opponent: { opponent: 'prep:5', color: 'w' } };
    await render({ position: AFTER_NF3 }, training({ getRepertoireMeta: () => of(meta) }));
    expect(trainer().opponent).toBeNull();
    expect(queueKeys().length).toBe(3);
    expect(TestBed.inject(HttpTestingController).match(() => true)).toEqual([]);
  });

  it('funktioniert mit der Offline-Kopie', async () => {
    localStorage.setItem(REPERTOIRE_OFFLINE_PREFIX + '1', JSON.stringify({ meta: { id: 1, name: 'Kurs' }, pgn: PGN, states: STATES }));
    const offline = () => throwError(() => ({ status: 504 }));
    const el = await render({ position: AFTER_NF3 }, training({ getPgn: offline, getLineStates: offline, getRepertoireMeta: offline }));
    expect(trainer().offlineSession).toBeTrue();
    expect(queueKeys().length).toBe(3);
    expect(el.querySelector('.position-title')).not.toBeNull();
  });

  it('Ladefehler: die vorhandene Fehleranzeige, keine Filterzeile', async () => {
    const fail = () => throwError(() => ({ status: 500 }));
    const el = await render({ position: AFTER_NF3 }, training({ getPgn: fail }));
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector('.position-bar')).toBeNull();
  });

  describe('am Ende', () => {
    const metaOf = (missing: number[]) => (id: number): Observable<RepertoireMeta> => missing.includes(id)
      ? throwError(() => ({ status: 404 })) : of({ name: `Rep ${id}`, opponent: null });

    it('„Weiter mit …" überspringt gelöschte und fremde Eingaben und reicht den Rest weiter', async () => {
      // Auch eine Offline-Kopie macht ein gelöschtes Repertoire nicht wieder erreichbar.
      localStorage.setItem(REPERTOIRE_OFFLINE_PREFIX + '7', JSON.stringify({ meta: { id: 7, name: 'alt' }, pgn: '', states: [] }));
      const el = await render({ position: AFTER_NF3, color: 'w', next: 'x,-3,7,8,9', moves: 'm' },
        training({ getRepertoireMeta: metaOf([7]) }));
      const router = TestBed.inject(Router);
      spyOn(router, 'navigateByUrl').and.resolveTo(true);
      const navigate = spyOn(router, 'navigate').and.resolveTo(true);
      skipAll();
      expect(trainer().phase).toBe('DONE');
      expect(trainer().positionFilter!.next).toEqual({ id: 8, name: 'Rep 8', rest: [9] });
      expect(el.querySelector('.position-tree')).toBeNull();
      click(el, '.position-next');
      await fixture!.whenStable();
      expect(navigate).toHaveBeenCalledWith(['/repertoires', 8, 'train'],
        { queryParams: { position: AFTER_NF3, color: 'w', next: '9', moves: 'm' }, replaceUrl: true });
    });

    it('„Weiter mit …": Server nicht erreichbar (504), aber heruntergeladen — Name aus der Kopie', async () => {
      localStorage.setItem(REPERTOIRE_OFFLINE_PREFIX + '8', JSON.stringify({ meta: { id: 8, name: 'Kopie' }, pgn: '', states: [] }));
      const el = await render({ position: AFTER_NF3, next: '8' }, training({
        getRepertoireMeta: (id: number) => id === 8 ? throwError(() => ({ status: 504 })) : of({ name: 'Kurs', opponent: null }) }));
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('en', { repertoireTrainer: { positionNext: 'Weiter mit {{name}}' } });
      translate.use('en');
      skipAll();
      expect(el.querySelector('.position-next')!.textContent).toContain('Weiter mit Kopie');
    });

    it('nach dem letzten: Link zurück zum Gesamtbaum mit Zügen und Farbe', async () => {
      const el = await render({ position: AFTER_NF3, color: 'w', next: '7', moves: 'm', only: '7,8' }, training({
        getRepertoireMeta: (id: number) => id === 7 ? metaOf([7])(id) : metaOf([])(id) }));
      skipAll();
      expect(el.querySelector('.position-next')).toBeNull();
      expect(el.querySelector('a.position-tree')!.getAttribute('href')).toBe('/repertoires/tree?moves=m&color=w&only=7,8');
    });

    it('keine Linie mit der Stellung: eine Aktion, kein „in den Pool aufnehmen"', async () => {
      const el = await render({ position: 'kaputt' });
      expect(trainer().phase).toBe('EMPTY');
      expect(el.querySelectorAll('.msg button, .msg a').length).toBe(1);
      expect(el.querySelector('a.position-tree')).not.toBeNull();
    });
  });

  it('✕ baut den Trainer ohne Filter neu auf', async () => {
    @Component({ template: '' })
    class BlankComponent {}
    TestBed.configureTestingModule({
      providers: [
        { provide: OfflineQueueService, useValue: { enqueue: () => true } },   // der echte Dienst hält whenStable() 4 s auf
        provideRouter([
          { path: 'repertoires', component: BlankComponent },
          { path: 'repertoires/:id/train', component: RepertoireTrainerComponent },
        ]),
        ...providers(training()),
      ],
    });
    const harness = await RouterTestingHarness.create();
    const first = await harness.navigateByUrl(`/repertoires/1/train?position=${encodeURIComponent(AFTER_NF3)}`,
      RepertoireTrainerComponent);
    await harness.fixture.whenStable();
    harness.detectChanges();
    (harness.routeNativeElement!.querySelector('.position-clear') as HTMLElement).click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/repertoires/1/train');
    expect(harness.routeNativeElement!.querySelector('.position-bar')).toBeNull();
    expect(first.queue.length).toBe(3);
  });
});
