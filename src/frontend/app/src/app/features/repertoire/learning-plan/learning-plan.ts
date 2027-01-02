/** Rechenteil des Lernplans (#88). Tage sind ganze Zahlen (Tage seit 1970, Kalendertag des Nutzers), gezählt werden Linien. */

/** Ab dieser Stufe gilt eine Linie als gelernt. Gleich in `RepertoireCardState.LearnedLevel`. */
export const LEARNED_LEVEL = 5;
/** So lange braucht eine Linie bei täglichem Üben vom ersten Lernen bis {@link LEARNED_LEVEL} (4 h, 10 h, 1, 2,5 Tage und etwas Luft). */
export const SETTLE_DAYS = 6;
/** Das Tempo kommt aus diesem Zeitraum … */
const PACE_DAYS = 14;
/** … und gilt erst nach so vielen Lerntagen; bis dahin rechnet die Vorhersage mit dem Pensum. */
const PACE_MIN_DAYS = 3;
/** Eine Vorhersage weiter in der Zukunft sagt nichts mehr. */
const MAX_FORECAST_DAYS = 3660;
/** Nach dem Lernen kommen vier Wiederholungen bis Stufe 5, danach weitere so viele Tage nach dem Lernen (1 und 2,5 Wochen, 1,5 und 3 Monate). */
const REVIEWS_TO_LEARNED = 4;
const LATER_REVIEWS = [13, 31, 76, 166];
const SECONDS_PER_NEW_MOVE = 20;
const SECONDS_PER_REVIEW_MOVE = 5;

export interface PlanLine {
  key: string;
  /** Eigene Züge. */
  moves: number;
  /** Tag des ersten Lernens; `null` = noch neu. */
  started: number | null;
  learned: boolean;
  /** `null` bei gelernten Linien: schon vor dem Lernplan. */
  learnedOn: number | null;
  due: boolean;
}

export interface PlanGoal {
  start: number;
  due: number | null;
  perDay: number | null;
  /** Lerntage als Bits, 1 = Montag … 64 = Sonntag. */
  weekdays: number;
}

/** `none` = zuletzt nichts Neues gelernt, also keine Vorhersage. */
export type PlanStatus = 'done' | 'late' | 'early' | 'onTime' | 'open' | 'none';

export interface GoalPlan {
  goal: PlanGoal;
  /** Linien, die zu Beginn noch nicht gelernt waren. */
  total: number;
  learned: number;
  /** Noch nie gelernt. */
  fresh: number;
  /** Neue Linien am Lerntag, damit das Ziel zu halten ist; `null` = bis zum Datum bleibt kein Lerntag. */
  pace: number | null;
  today: { done: number; target: number };
  week: { done: number; target: number };
  dueReviews: number;
  minutes: number;
  finish: number | null;
  status: PlanStatus;
  /** Tage zwischen Zieldatum und Vorhersage. */
  days: number;
  /** Noch zu lernende Linien am Ende des Tages. */
  planned: (day: number) => number;
  actual: (day: number) => number;
  forecast: ((day: number) => number) | null;
}

export function dayOf(date: Date): number {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 864e5);
}
export function dayOfIso(iso: string | null | undefined): number | null {
  const date = iso ? new Date(iso) : null;
  return date && !isNaN(date.getTime()) ? dayOf(date) : null;
}
/** "YYYY-MM-DD" ⇄ Tag. */
export function dayOfYmd(ymd: string): number { return Math.round(Date.parse(ymd + 'T00:00:00Z') / 864e5); }
export function ymdOf(day: number): string { return new Date(day * 864e5).toISOString().slice(0, 10); }
/** Für die `DatePipe`: Mitternacht am Ort des Nutzers. */
export function dateOf(day: number): Date {
  const utc = new Date(day * 864e5);
  return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
}
/** 0 = Montag. */
export function weekdayOf(day: number): number { return (day + 3) % 7; }
export function weekdayCount(mask: number): number { return [0, 1, 2, 3, 4, 5, 6].filter(d => mask >> d & 1).length; }

/** Lerntage von `from` bis `to`, beide eingeschlossen. */
export function learnDays(from: number, to: number, mask: number): number {
  if (to < from) return 0;
  const weeks = Math.floor((to - from + 1) / 7);
  let n = weeks * weekdayCount(mask);
  for (let day = from + weeks * 7; day <= to; day++) n += mask >> weekdayOf(day) & 1;
  return n;
}

/** Der `n`-te Lerntag ab `from`. */
export function nthLearnDay(from: number, n: number, mask: number): number {
  const perWeek = weekdayCount(mask), weeks = Math.floor((n - 1) / perWeek);
  let day = from + weeks * 7;
  for (let left = n - weeks * perWeek; ; day++) if (mask >> weekdayOf(day) & 1 && --left === 0) return day;
}

/** Wie viele Linien am Lerntag nötig sind, um `lines` von `from` an bis `due` zu lernen; `null` = es bleibt kein Lerntag. */
export function neededPace(lines: number, from: number, due: number, mask: number): number | null {
  const days = learnDays(from, due - SETTLE_DAYS, mask);
  return lines === 0 ? 0 : days ? Math.ceil(lines / days) : null;
}

export function planGoal(goal: PlanGoal, all: readonly PlanLine[], today: number): GoalPlan {
  const { start, due, weekdays } = goal;
  const lines = all.filter(l => !l.learned || (l.learnedOn !== null && l.learnedOn >= start));
  const total = lines.length, learned = lines.filter(l => l.learned).length;
  const freshAtStart = lines.filter(l => l.started === null || l.started >= start).length, underway = total - freshAtStart;
  const fresh = lines.filter(l => l.started === null).length;
  const startedSince = (day: number) => lines.filter(l => l.started !== null && l.started >= day).length;
  const settled = (from: number, day: number) => Math.min(1, Math.max(0, (day - from) / SETTLE_DAYS));

  const introDays = due === null ? 0 : learnDays(start, due - SETTLE_DAYS, weekdays);
  const planPace = due === null ? goal.perDay ?? 1 : introDays ? freshAtStart / introDays : freshAtStart;
  const planned = (day: number) =>
    total - Math.min(freshAtStart, planPace * learnDays(start, day - SETTLE_DAYS, weekdays)) - underway * settled(start, day);

  const learnedDays = lines.filter(l => l.learned).map(l => l.learnedOn!);
  const actual = (day: number) => total - learnedDays.filter(d => d <= day).length;

  // Pensum: was am Morgen noch neu war, verteilt auf die Lerntage, die bleiben.
  const from = Math.max(today, start), doneToday = startedSince(today), openToday = fresh + doneToday;
  const pace = due === null ? goal.perDay : neededPace(openToday, from, due, weekdays);
  const quota = Math.min(openToday, pace ?? Math.ceil(planPace));
  const isLearnDay = today >= start && !!(weekdays >> weekdayOf(today) & 1);
  const monday = today - weekdayOf(today), doneBefore = startedSince(Math.max(monday, start)) - doneToday;
  const week = Math.min(openToday, quota * learnDays(from, monday + 6, weekdays));

  // Vorhersage: im bisherigen Tempo weiter; heute zählt mit, solange das Tagesziel offen ist.
  // Heute zählt erst mit, wenn schon etwas Neues dabei war.
  const since = Math.max(start, today - PACE_DAYS + 1), daysSoFar = learnDays(since, doneToday ? today : today - 1, weekdays);
  const speed = daysSoFar < PACE_MIN_DAYS ? pace ?? planPace : startedSince(since) / daysSoFar;
  const settling = total - learned - fresh, next = isLearnDay && doneToday < quota ? today : Math.max(today + 1, start);
  const introNeeded = fresh && speed > 0 ? Math.ceil(fresh / speed - 1e-9) : 0;
  let finish: number | null = null;
  if (total === learned) finish = Math.max(today, start);
  else if (!fresh) finish = today + SETTLE_DAYS;
  else if (introNeeded && introNeeded <= MAX_FORECAST_DAYS) finish = nthLearnDay(next, introNeeded, weekdays) + SETTLE_DAYS;
  if (finish !== null && finish - today > MAX_FORECAST_DAYS) finish = null;
  const forecast = finish === null ? null : (day: number) =>
    Math.max(0, fresh - speed * learnDays(next, day - SETTLE_DAYS, weekdays)) + settling * (1 - settled(today, day));

  const days = finish === null || due === null ? 0 : Math.abs(due - finish);
  const status: PlanStatus = total === learned ? 'done' : finish === null ? 'none' : due === null ? 'open'
    : finish > due ? 'late' : finish < due ? 'early' : 'onTime';

  const target = isLearnDay ? quota : 0, dueLines = all.filter(l => l.due);
  const averageMoves = all.length ? all.reduce((sum, l) => sum + l.moves, 0) / all.length : 0;
  return {
    goal, total, learned, fresh, pace,
    today: { done: doneToday, target }, week: { done: doneBefore + doneToday, target: doneBefore + week },
    dueReviews: dueLines.length,
    minutes: minutesFor(Math.max(0, target - doneToday) * averageMoves, dueLines.reduce((sum, l) => sum + l.moves, 0)),
    finish, status, days, planned, actual, forecast,
  };
}

function minutesFor(newMoves: number, reviewMoves: number): number {
  return Math.ceil((newMoves * SECONDS_PER_NEW_MOVE + reviewMoves * SECONDS_PER_REVIEW_MOVE) / 60);
}

export interface Workload {
  lines: number;
  perDay: number;
  perWeek: number;
  /** Höchstens so viele Wiederholungen am Lerntag, wenn alles stimmt. */
  reviews: number;
  minutes: number;
  finish: number;
}

/** Was ein Ziel täglich verlangt; `null` = nichts zu lernen oder das Datum liegt zu nah. */
export function workload(goal: PlanGoal, lines: readonly PlanLine[], today: number): Workload | null {
  const open = lines.filter(l => !l.learned), fresh = open.filter(l => l.started === null).length, from = Math.max(today, goal.start);
  if (!open.length || !goal.weekdays) return null;
  const pace = goal.due === null ? goal.perDay : neededPace(fresh, from, goal.due, goal.weekdays);
  if (pace === null || (pace < 1 && fresh) || (goal.due !== null && goal.due < from + SETTLE_DAYS)) return null;
  const perDay = Math.min(pace, fresh), last = perDay ? nthLearnDay(from, Math.ceil(fresh / perDay), goal.weekdays) : from;
  const later = LATER_REVIEWS.filter(day => day <= last - from).length;
  const reviews = perDay * (REVIEWS_TO_LEARNED + later);
  const moves = open.reduce((sum, l) => sum + l.moves, 0) / open.length;
  return {
    lines: fresh, perDay, perWeek: Math.min(fresh, perDay * weekdayCount(goal.weekdays)), reviews,
    minutes: minutesFor(perDay * moves, reviews * moves), finish: last + SETTLE_DAYS,
  };
}

export interface PlanPoint { day: number; planned: number; actual: number | null; forecast: number | null }

/** Der Verlauf über alle `plans`; `days` = wie viele Tage zwischen zwei Punkten höchstens nötig sind, damit es etwa `most` werden. */
export function planPoints(plans: readonly GoalPlan[], today: number, most = 180): PlanPoint[] {
  if (!plans.length) return [];
  const start = Math.min(today, ...plans.map(p => p.goal.start));
  const planEnd = Math.max(today + 7, ...plans.map(p => p.goal.due ?? p.finish ?? today));
  const finish = Math.max(planEnd, ...plans.map(p => p.finish ?? today));
  // Eine Vorhersage weit hinter dem Ziel soll den Plan nicht zusammendrücken.
  const end = Math.min(finish, planEnd + Math.max(30, planEnd - start)), step = Math.max(1, Math.ceil((end - start) / most));
  const days = new Set<number>([start, today, end]);
  for (let day = start; day < end; day += step) days.add(day);
  const sum = (of: (p: GoalPlan) => number) => plans.reduce((n, p) => n + of(p), 0);
  const known = plans.every(p => p.forecast);
  return [...days].sort((a, b) => a - b).map(day => ({
    day, planned: sum(p => p.planned(day)),
    actual: day <= today ? sum(p => p.actual(day)) : null,
    forecast: day >= today && known ? sum(p => p.forecast!(day)) : null,
  }));
}
