import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { MistakesCollectionComponent } from './mistakes-collection.component';
import { GamesService, SavedGame } from './games.service';
import { MistakeJudgeService } from './mistake-judge.service';
import { SnackbarService } from '../../core/snackbar.service';
import { MistakesSession } from './mistakes-session';
import { Mistake } from './mistakes.util';
import { inFrame } from '../../testing/phone-frame';

/** UI-Sweep 2026-10-11: Grund unter „Starten", Einzahl, Material-Filter auf /games/mistakes. */
describe('MistakesCollectionComponent (UI-Sweep 2026-10-11)', () => {
  const game = (id: number, c1: string, c2: string, done: boolean): SavedGame => ({
    id, source: 'pgn', shareToken: 't' + id, moveCount: 40, createdAt: '2026-10-01T00:00:00Z',
    classifier1: c1, classifier2: c2,
    analysis: done ? { status: 'done', analyzed: 40, total: 40 } : null,
  });

  async function setup(games: SavedGame[]) {
    TestBed.configureTestingModule({
      imports: [MistakesCollectionComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: GamesService, useValue: { list: () => of(games) } },
        { provide: MistakeJudgeService, useValue: {} },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('de', { games: { mistakes: { collection: {
      selection: '{{games}} Partien gewählt, davon {{analysed}} analysiert',
      selectionOne: '1 Partie gewählt, davon {{analysed}} analysiert',
      noneAnalysed: 'Noch keine dieser Partien ist fertig analysiert.',
      noGames: 'Für diese Auswahl gibt es keine Partien.',
    } } } });
    translate.use('de');
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(MistakesCollectionComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const loader = TestbedHarnessEnvironment.loader(fixture);
    return { fixture, el: fixture.nativeElement as HTMLElement, component: fixture.componentInstance, loader, navigate };
  }

  it('nennt unter dem gesperrten „Starten" den Grund, wenn keine Partie analysiert ist', async () => {
    const { el } = await setup([game(1, 'Landesliga', '2026/27', false)]);
    const start = el.querySelector('button.start') as HTMLButtonElement;
    expect(start.disabled).toBeTrue();
    expect(el.querySelector('.disabled-reason')?.textContent).toContain('Noch keine dieser Partien ist fertig analysiert.');
  });

  it('ohne gespeicherte Partien: Leerzustand mit Weg zur Partienliste statt Filter und gesperrtem „Starten"', async () => {
    const { el } = await setup([]);
    const empty = el.querySelector('.empty-state')!;
    expect(empty.textContent).toContain('games.empty');
    expect(empty.querySelector('a')!.getAttribute('href')).toBe('/games');
    expect(el.querySelector('.filters, .start, .disabled-reason, .count')).toBeNull();
  });

  it('nennt „keine Partien", wenn die Auswahl leer ist', async () => {
    const { el, fixture, component } = await setup([game(1, 'Landesliga', '2026/27', true)]);
    component.filter1 = 'Bundesliga';
    fixture.detectChanges();
    expect(el.querySelector('.empty-state')).toBeNull();
    expect(el.querySelector('.filters')).not.toBeNull();
    expect(el.querySelector('.disabled-reason')?.textContent).toContain('Für diese Auswahl gibt es keine Partien.');
  });

  it('zeigt keinen Grund, sobald eine analysierte Partie da ist', async () => {
    const { el } = await setup([game(1, 'Landesliga', '2026/27', true)]);
    expect((el.querySelector('button.start') as HTMLButtonElement).disabled).toBeFalse();
    expect(el.querySelector('.disabled-reason')).toBeNull();
  });

  // Falz-Runde 16.10.: „Starten" steht vor dem Erklärsatz, die Auswahlzahl in seiner Zeile.
  it('Startknopf und Auswahlzahl in einer Zeile, der Erklärsatz erst danach', async () => {
    const { el } = await setup([game(1, 'Landesliga', '2026/27', true)]);
    const row = el.querySelector('.start-row')!;
    expect(row.querySelector('button.start')).not.toBeNull();
    expect(row.querySelector('.count')).not.toBeNull();
    const hint = el.querySelector('.hint')!;
    expect(row.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('schreibt bei genau einer Partie die Einzahl', async () => {
    const { el } = await setup([game(1, 'Landesliga', '2026/27', false)]);
    expect(el.querySelector('.count')?.textContent?.trim()).toBe('1 Partie gewählt, davon 0 analysiert');
  });

  it('schreibt bei mehreren Partien die Mehrzahl', async () => {
    const { el } = await setup([game(1, 'Landesliga', '2026/27', true), game(2, 'Landesliga', '2025/26', false)]);
    expect(el.querySelector('.count')?.textContent?.trim()).toBe('2 Partien gewählt, davon 1 analysiert');
  });

  it('Filter sind mat-select in outline-Feldern; die Auswahl setzt filter1 und den URL-Parameter c1', async () => {
    const { el, component, loader, navigate } = await setup([
      game(1, 'Landesliga', '2026/27', true), game(2, 'Bundesliga', '2026/27', true),
    ]);
    expect(el.querySelectorAll('.filters select').length).toBe(0);
    expect(el.querySelectorAll('.filters mat-form-field.mat-form-field-appearance-outline').length).toBe(2);
    const select = await loader.getHarness(MatSelectHarness.with({ selector: '.filter1' }));
    await select.open();
    await select.clickOptions({ text: 'Landesliga' });
    expect(component.filter1).toBe('Landesliga');
    expect(component.selected().length).toBe(1);
    expect(navigate).toHaveBeenCalled();
    const extras = navigate.calls.mostRecent().args[1]!;
    expect(extras.queryParams).toEqual(jasmine.objectContaining({ c1: 'Landesliga' }));
  });
});

describe('MistakesCollectionComponent: Training (d15)', () => {
  const task = (ply: number): Mistake => ({
    ply, white: true, cls: 'blunder', fenBefore: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', playedSan: 'Qh5', playedUci: 'd1h5',
    bestUci: 'g1f3', bestSan: 'Nf3', acceptUci: ['g1f3'], acceptSan: ['Nf3'], checkUnlisted: false,
    evalBefore: { cp: 30 }, evalAfter: { cp: -250 }, lostPercent: 24.3, candidates: [],
  });

  function train(count: number, games: number, width = '') {
    TestBed.configureTestingModule({
      imports: [MistakesCollectionComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: GamesService, useValue: { list: () => of([]) } }, { provide: MistakeJudgeService, useValue: {} },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      ],
    });
    const fixture = TestBed.createComponent(MistakesCollectionComponent);
    const el = fixture.nativeElement as HTMLElement;
    el.style.width = width;
    document.body.appendChild(el);
    fixture.componentInstance.sessionGames.set(games);
    fixture.componentInstance.training.set(new MistakesSession({ white: Array.from({ length: count }, (_, i) => task(2 + i * 2)), black: [] }, 'white'));
    fixture.detectChanges();
    return el;
  }

  it('der Seitentitel steht nur einmal, der Trainer trägt kein title-Attribut', () => {
    const el = train(2, 1);
    expect(el.textContent!.split('games.mistakes.collection.title').length - 1).toBe(1);
    expect(el.querySelector('app-mistakes-trainer')!.hasAttribute('title')).toBeFalse();
    expect(el.querySelector('app-mistakes-trainer .close')).not.toBeNull();
    el.remove();
  });

  it('Quellenzeile: ein Fehler, mehrere aus einer Partie, mehrere Partien', () => {
    for (const [count, games, key] of [[1, 1, 'sourceSingle'], [2, 1, 'sourceOne'], [2, 2, 'source']] as const) {
      const el = train(count, games);
      expect(el.querySelector('.source')!.textContent!.trim()).toBe('games.mistakes.collection.' + key);
      el.remove();
      TestBed.resetTestingModule();
    }
  });

  it('ab 900 px steht der Trainer neben dem Brett, das Brett passt ins Fenster', () => {
    const el = train(2, 1);
    const board = el.querySelector('.board-wrap')!.getBoundingClientRect();
    const trainer = el.querySelector('app-mistakes-trainer')!.getBoundingClientRect();
    expect(window.innerWidth).toBeGreaterThanOrEqual(900);
    expect(trainer.left).toBeGreaterThanOrEqual(board.right);
    expect(trainer.top).toBeLessThan(board.bottom);
    expect(trainer.width).toBeGreaterThanOrEqual(320);
    expect(board.width).toBeLessThanOrEqual(560);
    expect(el.querySelector('.source')!.getBoundingClientRect().top).toBeGreaterThanOrEqual(trainer.bottom);
    // Niedriges Fenster: das Brett richtet sich nach der Höhe (Fenster − 190 px), nicht nach der 560-px-Grenze.
    const low = inFrame(el, 1366, root => root.querySelector('.board-wrap')!.getBoundingClientRect().width, 600);
    expect(low).toBeLessThanOrEqual(410);
    expect(low).toBeGreaterThanOrEqual(300);
    el.remove();
  });
});

describe('MistakesCollectionComponent: Ladefehler (F2-006)', () => {
  it('zeigt app-load-error statt „keine Partien“; Erneut versuchen lädt', async () => {
    let fail = true;
    const list = jasmine.createSpy('list').and.callFake(() => (fail ? throwError(() => ({ status: 500 })) : of([])));
    TestBed.configureTestingModule({
      imports: [MistakesCollectionComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: GamesService, useValue: { list } },
        { provide: MistakeJudgeService, useValue: {} },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      ],
    });
    const fixture = TestBed.createComponent(MistakesCollectionComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-load-error')).toBeTruthy();
    expect(el.querySelector('.filters')).toBeNull();
    fail = false;
    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(list).toHaveBeenCalledTimes(2);
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelector('.empty-state')).toBeTruthy();
  });
});

describe('MistakesCollectionComponent: Ausblenden scheitert (F2-008)', () => {
  it('meldet den Fehlschlag per Snackbar', () => {
    const warn = jasmine.createSpy('warn');
    TestBed.configureTestingModule({
      imports: [MistakesCollectionComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: GamesService, useValue: { list: () => of([]), dismissMistake: () => throwError(() => ({ status: 0 })) } },
        { provide: MistakeJudgeService, useValue: {} },
        { provide: SnackbarService, useValue: { warn } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      ],
    });
    const c = TestBed.createComponent(MistakesCollectionComponent).componentInstance;
    (c as unknown as { dismiss(m: unknown): void }).dismiss({ gameId: 4, ply: 12 });
    expect(warn).toHaveBeenCalledOnceWith('games.mistakes.dismissFailed');
  });
});
