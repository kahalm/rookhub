import { PlanGoal, PlanLine, dayOfYmd, learnDays, neededPace, nthLearnDay, planGoal, planPoints, weekdayOf, workload, ymdOf } from './learning-plan';

const MONDAY = dayOfYmd('2027-01-04'), ALL = 127, WORKDAYS = 31;
const line = (key: string, more: Partial<PlanLine> = {}): PlanLine => ({ key, moves: 10, started: null, learned: false, learnedOn: null, due: false, ...more });
const fresh = (n: number) => Array.from({ length: n }, (_, i) => line('n' + i));
const goal = (more: Partial<PlanGoal> = {}): PlanGoal => ({ start: MONDAY, due: MONDAY + 25, perDay: null, weekdays: ALL, ...more });

describe('Lernplan: Tage', () => {
  it('zählt Lerntage und findet den n-ten', () => {
    expect(weekdayOf(MONDAY)).toBe(0);
    expect(ymdOf(MONDAY)).toBe('2027-01-04');
    expect(learnDays(MONDAY, MONDAY + 13, WORKDAYS)).toBe(10);
    expect(learnDays(MONDAY + 5, MONDAY + 6, WORKDAYS)).toBe(0);
    expect(learnDays(MONDAY, MONDAY - 1, ALL)).toBe(0);
    for (const n of [1, 5, 6, 11]) expect(learnDays(MONDAY, nthLearnDay(MONDAY, n, WORKDAYS), WORKDAYS)).toBe(n);
    expect(nthLearnDay(MONDAY, 6, WORKDAYS)).toBe(MONDAY + 7);
  });

  it('das Pensum lässt sechs Tage zum Festigen', () => {
    expect(neededPace(40, MONDAY, MONDAY + 25, ALL)).toBe(2);   // 20 Lerntage
    expect(neededPace(41, MONDAY, MONDAY + 25, ALL)).toBe(3);
    expect(neededPace(5, MONDAY, MONDAY + 5, ALL)).toBeNull();
    expect(neededPace(0, MONDAY, MONDAY + 5, ALL)).toBe(0);
  });
});

describe('Lernplan: Ziel', () => {
  it('am ersten Tag: Pensum, Plan und Vorhersage enden am selben Tag', () => {
    const p = planGoal(goal(), fresh(40), MONDAY);
    expect([p.total, p.learned, p.pace, p.today.done, p.today.target, p.week.target]).toEqual([40, 0, 2, 0, 2, 14]);
    expect(p.planned(MONDAY)).toBe(40);
    expect(p.planned(MONDAY + 25)).toBe(0);
    expect(p.forecast!(MONDAY)).toBe(40);
    expect(p.forecast!(p.finish!)).toBe(0);
    expect([p.finish, p.status]).toEqual([MONDAY + 25, 'onTime']);
  });

  it('versäumte Tage: mehr am Tag, Vorhersage zu spät', () => {
    const lines = [...fresh(36), ...[0, 1, 2, 3].map(i => line('s' + i, { started: MONDAY + i }))];
    const p = planGoal(goal(), lines, MONDAY + 10);
    expect(p.pace).toBe(4);   // 36 Linien an 10 Tagen
    expect(p.status).toBe('late');
    expect(p.days).toBe(p.finish! - (MONDAY + 25));
    expect(p.forecast!(p.finish!)).toBeCloseTo(0);
    expect(p.forecast!(p.finish! - 1)).toBeGreaterThan(0);
  });

  it('heute Gelerntes zählt aufs Tagesziel, der Lernstand erst ab Stufe 5', () => {
    const lines = [...fresh(38), line('a', { started: MONDAY + 1 }), line('b', { started: MONDAY + 1 })];
    const p = planGoal(goal(), lines, MONDAY + 1);
    expect(p.today).toEqual({ done: 2, target: 3 });   // 40 Linien an 19 Tagen
    expect(p.learned).toBe(0);
    expect(p.week.done).toBe(2);
  });

  it('vor Beginn Gelerntes zählt nicht zum Ziel, später Gelerntes senkt die Linie an seinem Tag', () => {
    const lines = [line('alt', { learned: true }), line('davor', { learned: true, learnedOn: MONDAY - 2, started: MONDAY - 9 }),
      line('neu', { learned: true, learnedOn: MONDAY + 7, started: MONDAY }), line('offen')];
    const p = planGoal(goal(), lines, MONDAY + 9);
    expect([p.total, p.learned]).toEqual([2, 1]);
    expect([p.actual(MONDAY + 6), p.actual(MONDAY + 7)]).toEqual([2, 1]);
  });

  it('kein Lerntag: kein Tagesziel; zwei Wochen Pause: keine Vorhersage; alles gelernt: fertig', () => {
    expect(planGoal(goal({ weekdays: WORKDAYS }), fresh(9), MONDAY + 5).today.target).toBe(0);
    const paused = planGoal(goal({ due: MONDAY + 60 }), fresh(9), MONDAY + 20);
    expect([paused.status, paused.forecast]).toEqual(['none', null]);
    expect(planGoal(goal(), [line('x', { learned: true, learnedOn: MONDAY + 1, started: MONDAY })], MONDAY + 2).status).toBe('done');
  });

  it('eigenes Tempo: ohne Zieldatum, mit Vorhersage', () => {
    const p = planGoal(goal({ due: null, perDay: 5 }), fresh(12), MONDAY);
    expect([p.status, p.pace, p.today.target]).toEqual(['open', 5, 5]);
    expect(p.finish).toBe(MONDAY + 2 + 6);
  });

  it('nach dem Zieldatum bleibt ein Tagesziel', () => {
    const p = planGoal(goal(), fresh(40), MONDAY + 30);
    expect([p.pace, p.today.target]).toEqual([null, 2]);
  });
});

describe('Lernplan: Pensum und Verlauf', () => {
  it('rechnet Wiederholungen und Dauer; ein zu nahes Datum geht nicht', () => {
    const w = workload(goal(), fresh(40), MONDAY)!;
    expect([w.lines, w.perDay, w.perWeek, w.reviews, w.finish]).toEqual([40, 2, 14, 10, MONDAY + 25]);
    expect(w.minutes).toBe(15);   // 20 neue Züge zu 20 s, 100 wiederholte zu 5 s
    expect(workload(goal({ due: MONDAY + 5 }), fresh(4), MONDAY)).toBeNull();
    expect(workload(goal({ weekdays: 0 }), fresh(4), MONDAY)).toBeNull();
    expect(workload(goal(), [line('x', { learned: true })], MONDAY)).toBeNull();
  });

  it('der Verlauf trägt heute Stand und Vorhersage und bleibt übersichtlich', () => {
    const today = MONDAY + 2, points = planPoints([planGoal(goal({ due: MONDAY + 700 }), fresh(40), today)], today);
    const now = points.find(p => p.day === today)!;
    expect(now.actual).toBe(now.forecast);
    expect(points.length).toBeLessThan(190);
    expect(points.filter(p => p.day > today).every(p => p.actual === null)).toBeTrue();
    expect(planPoints([], today)).toEqual([]);
  });
});
