import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { RepertoireService } from '../../../core/repertoire.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { parsePgnText } from '../../../shared/pgn-viewer/pgn-parser';
import { LineStateDto } from '../repertoire-training.service';
import { LearningGoal, LearningGoalService, planLines } from './learning-goal.service';
import { LearningGoalComponent } from './learning-goal.component';
import { PlanLine, dayOf, ymdOf } from './learning-plan';
import { LearningPlanComponent } from './learning-plan.component';

const TODAY = dayOf(new Date());
const goal = (id: number, more: Partial<LearningGoal> = {}): LearningGoal =>
  ({ id, repertoires: [{ id: id * 10, name: 'Rep ' + id }], startDay: ymdOf(TODAY - 10), dueDay: ymdOf(TODAY + 30), linesPerDay: null, weekdays: 127, ...more });
const lines = (n: number, more: Partial<PlanLine> = {}): PlanLine[] =>
  Array.from({ length: n }, (_, i) => ({ key: 'k' + i, moves: 8, started: null, learned: false, learnedOn: null, due: false, ...more }));

describe('planLines', () => {
  const PGN = [['A', '1. e4 e5 2. Nf3'], ['A', '1. e4 e5 2. Nf3'], ['A', '1. e4 c5 2. Nf3'], ['B', '1. e4 e6 2. d4']]
    .map(([c, m], i) => `[Event "T"]\n[White "L${i}"]\n[Black "${c}"]\n\n${m} *`).join('\n\n');
  const state = (lineKey: string, more: Partial<LineStateDto>): LineStateDto =>
    ({ lineKey, level: 1, reps: 1, lapses: 0, dueAt: '2020-01-01T00:00:00Z', lastReviewedAt: null, inPool: true, paused: false, ...more });
  const run = (states: LineStateDto[] = [], skippedChapters: string[] = []) =>
    planLines(parsePgnText(PGN), () => 'w', states, { skippedChapters, decisions: null }, Date.now());

  it('zählt gleiche Linien einmal und lässt ausgelassene Kapitel und pausierte Linien weg', () => {
    const all = run();
    expect(all.length).toBe(3);
    expect(all.every(l => l.started === null && !l.learned && l.moves === 2)).toBeTrue();
    expect(run([], ['B']).length).toBe(2);
    expect(run([state(all[0].key, { paused: true })]).map(l => l.key)).toEqual(all.slice(1).map(l => l.key));
  });

  it('gelernt ab Stufe 5; nur im Pool heißt noch neu', () => {
    const [a, b, c] = run().map(l => l.key);
    const got = run([state(a, { level: 5, startedAt: '2027-01-02T12:00:00Z', learnedAt: '2027-01-08T12:00:00Z' }), state(b, { level: 4, startedAt: '2027-01-02T12:00:00Z' }), state(c, { level: 0 })]);
    expect(got.map(l => l.learned)).toEqual([true, false, false]);
    expect(got.map(l => l.started === null)).toEqual([false, false, true]);
    expect(ymdOf(got[0].learnedOn!)).toBe('2027-01-08');
    expect(got[2].due).toBeTrue();
  });
});

describe('Lernplan-Seiten', () => {
  let service: jasmine.SpyObj<LearningGoalService>;

  function setup(goals: LearningGoal[], byRepertoire: Record<number, PlanLine[]>, query: Record<string, string> = {}) {
    service = jasmine.createSpyObj('LearningGoalService', ['list', 'save', 'remove', 'lines']);
    service.list.and.returnValue(of(goals));
    service.remove.and.returnValue(of(undefined));
    service.save.and.returnValue(of(goals[0]));
    service.lines.and.callFake(id => Promise.resolve(byRepertoire[id] ?? []));
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideTranslateService(), { provide: LearningGoalService, useValue: service },
        { provide: RepertoireService, useValue: { list: () => of([{ id: 10, name: 'Rep 1' }, { id: 20, name: 'Rep 2' }]) } },
        { provide: ConfirmService, useValue: { ask: () => of(true) } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } }],
    });
  }
  async function page<T>(type: new () => T) {
    const fixture = TestBed.createComponent(type);
    for (let i = 0; i < 3; i++) { fixture.detectChanges(); await fixture.whenStable(); }
    fixture.detectChanges();
    return { fixture, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  it('ohne Ziel: ein Satz und der Weg zum Anlegen', async () => {
    setup([], {});
    const { el } = await page(LearningPlanComponent);
    expect(el.querySelector('.empty-state a')!.getAttribute('href')).toBe('/repertoires/plan/goal');
    expect(el.querySelector('app-plan-chart')).toBeNull();
  });

  it('zählt über alle Ziele, wählt eines im Verlauf und führt zum Lernen des dringendsten', async () => {
    setup([goal(1), goal(2, { dueDay: ymdOf(TODAY + 200) })], { 10: [...lines(30), ...lines(3, { started: TODAY })], 20: lines(20) });
    const { c, el, fixture } = await page(LearningPlanComponent);
    expect(c.day().done).toBe(3);
    expect(c.plans().length).toBe(2);
    expect(el.querySelectorAll('.goal').length).toBe(2);
    expect(c.points().find(p => p.day === TODAY)!.actual).toBe(53);
    expect(el.querySelector('.continue')!.getAttribute('href')).toMatch(/^\/repertoires\/(10|20)\/train\?mode=learn$/);
    c.chosen.set(2);
    fixture.detectChanges();
    expect(c.points().find(p => p.day === TODAY)!.actual).toBe(20);
  });

  it('zu spät: das Datum lässt sich verschieben', async () => {
    setup([goal(1)], { 10: [...lines(100), ...lines(4, { started: TODAY - 5 })] });
    const { c, el } = await page(LearningPlanComponent);
    expect(c.course()!.plan.status).toBe('late');
    expect(el.querySelector('.shift')!.getAttribute('href')).toBe(`/repertoires/plan/goal?id=1&due=${ymdOf(c.course()!.plan.finish!)}`);
  });

  it('nur noch Fälliges: „Weiterlernen“ führt zum Abfragen; ein Ziel ohne lesbares Repertoire bleibt löschbar', async () => {
    setup([goal(1), goal(2, { repertoires: [] })], { 10: lines(3, { started: TODAY - 9, due: true }) });
    const { c, el } = await page(LearningPlanComponent);
    expect(c.next()).toEqual({ id: 10, learn: false });
    expect(el.querySelectorAll('.goal').length).toBe(2);
    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.callThrough();
    c.remove(c.rows()[1]);
    expect(ask.calls.mostRecent().args.slice(0, 2)).toEqual(['learningPlan.deleteConfirm', { name: 'learningPlan.gone' }]);
    expect(service.remove).toHaveBeenCalledWith(2);
    expect(c.rows().length).toBe(1);
  });

  it('Ladefehler steht statt des Plans', async () => {
    setup([goal(1)], {});
    service.lines.and.callFake(() => Promise.reject(new Error('weg')));
    const { el } = await page(LearningPlanComponent);
    expect(el.querySelector('app-load-error')).not.toBeNull();
  });

  it('neues Ziel: Pensum erst mit Repertoire, dann speichern; vergebene Repertoires sind gesperrt', async () => {
    setup([goal(2)], { 10: lines(54) });
    const { c, fixture } = await page(LearningGoalComponent);
    expect(c.choices()!.map(x => x.taken)).toEqual([false, true]);
    expect(c.work()).toBeNull();
    c.toggle(10, true);
    await fixture.whenStable();
    expect(c.work()!.perDay).toBe(1);   // 60 Tage, die letzten sechs zum Festigen
    c.setDays([1, 2]);
    expect(c.work()!.perDay).toBeGreaterThan(1);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    await c.save();
    expect(service.save).toHaveBeenCalledWith(null, { repertoireIds: [10], startDay: ymdOf(TODAY), dueDay: ymdOf(TODAY + 60), linesPerDay: null, weekdays: 3 });
    expect(navigate).toHaveBeenCalledWith(['/repertoires/plan']);
  });

  it('ändern: übernimmt das Ziel, behält den Beginn und schlägt das Datum vor; ein Fehler lässt die Seite stehen', async () => {
    setup([goal(1, { dueDay: null, linesPerDay: 4, weekdays: 31 })], { 10: lines(20) }, { id: '1', due: ymdOf(TODAY + 90) });
    const { c } = await page(LearningGoalComponent);
    expect([c.mode(), c.due(), c.mask()]).toEqual(['date', ymdOf(TODAY + 90), 31]);
    service.save.and.returnValue(throwError(() => new Error('409')));
    const navigate = spyOn(TestBed.inject(Router), 'navigate');
    await c.save();
    expect(service.save.calls.mostRecent().args).toEqual([1, jasmine.objectContaining({ startDay: ymdOf(TODAY - 10), dueDay: ymdOf(TODAY + 90) })]);
    expect(navigate).not.toHaveBeenCalled();
    expect(c.saving()).toBeFalse();
  });
});

describe('LearningGoalService', () => {
  it('legt mit POST an und ändert mit PUT', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService()] });
    const service = TestBed.inject(LearningGoalService), http = TestBed.inject(HttpTestingController);
    const body = { repertoireIds: [1], startDay: '2027-01-04', dueDay: null, linesPerDay: 3, weekdays: 127 };
    service.save(null, body).subscribe();
    service.save(4, body).subscribe();
    http.expectOne({ method: 'POST', url: '/api/learning-goals' });
    http.expectOne({ method: 'PUT', url: '/api/learning-goals/4' });
  });
});
