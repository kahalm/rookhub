import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { coarseRuleFor } from '../../testing/coarse-pointer-rules';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService, TranslateService, TranslationObject } from '@ngx-translate/core';
import { WOODPECKER_STATS_DEBOUNCE_MS, WoodpeckerStatsPanelComponent } from './woodpecker-stats-panel.component';
import { connectivityInterceptor } from '../../core/connectivity.interceptor';
import { SERVER_RESTART_POLL_MS, ServerRestartService } from '../../core/server-restart.service';
import { TestServerRestartService, advance } from '../../testing/server-restart';
import { todayYmd, WoodpeckerPlan, WoodpeckerStats, WoodpeckerStatsCycle } from './woodpecker.service';

/** Ziffern allein — vergleicht Zahlen unabhängig von Sprache, Leer- und Trennzeichen („46 %“ / „46%“, „2,2“ / „2.2“). */
const digits = (s: string | null | undefined) => (s ?? '').replace(/\D+/g, ' ').trim();

describe('WoodpeckerStatsPanelComponent (0.957.0, Übersicht 2026-11-18)', () => {
  let fixture: ComponentFixture<WoodpeckerStatsPanelComponent>;
  let http: HttpTestingController;
  let el: HTMLElement;

  const DAY = 86_400_000;
  const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();
  /** Mittag in n Tagen (Ortszeit): von heute bis dorthin sind es — unabhängig von der Uhrzeit des Testlaufs — genau
   *  n + 1 Kalendertage (heute und der Fristtag zählen mit). */
  const noonIn = (n: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12, 0, 0).toISOString(); };
  /** Frist heute kurz vor Mitternacht: heute ist der letzte Tag. */
  const endOfToday = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).toISOString(); };
  const DAILY = { count: '{{today}} of {{target}}', how: '{{open}}+{{today}}:{{days}}', howLastDay: '{{open}}+{{today}} last day', reached: 'goal reached' };
  /** Zyklus 2 läuft seit gestern, Frist in 12,5 Tagen (→ „noch 13 Tage“). Der Plan trägt bewusst ALTE Zahlen im
   *  laufenden Zyklus (solved/timeSeconds 0): gezeigt wird der Stand aus `/stats`. */
  const plan = (attempted: number, over: Partial<WoodpeckerPlan> = {}): WoodpeckerPlan => ({
    id: 3, name: 'WP', createdAt: '', completedAt: null, books: [], setSize: 388, availableCount: 400,
    currentCycle: 2, maxCycles: 7, status: 'solving', nextCycleAt: null,
    cycles: [
      { number: 1, targetDays: 28, startedAt: iso(-30), deadline: iso(-2), finishedAt: iso(-2), attempted: 388, solved: 337, timeSeconds: 51379 },
      { number: 2, targetDays: 14, startedAt: iso(-1), deadline: iso(12.5), finishedAt: null, attempted, solved: 0, timeSeconds: 0 },
    ],
    ...over,
  });

  const row = (over: Partial<WoodpeckerStatsCycle>): WoodpeckerStatsCycle => ({
    number: 1, targetDays: 28, startedAt: '2026-10-09T22:00:00Z', finishedAt: '2026-11-06T22:00:00Z', attempted: 388,
    solved: 337, solvedClean: 337, hinted: 0, timeSeconds: 51379, ratePct: 86.9, avgSeconds: 132.4, daysUsed: 28,
    hintsTrackedCount: 0, sameAsNow: null, ...over,
  });

  /** Die echten Prod-Zahlen von Plan 1 am 10.11.2026 (73 gemeinsame Aufgaben). */
  const stats2 = (over: Partial<WoodpeckerStats> = {}): WoodpeckerStats => ({
    planId: 3, currentCycle: 2, setSize: 388,
    cycles: [
      row({ sameAsNow: { cycle: 1, count: 73, secondsNow: 5106, secondsThen: 11190, solvedNow: 55, solvedThen: 69,
        hintedNow: 0, hintedThen: 0, ratePctNow: 75.34, ratePctThen: 94.52, timeRatio: 0.4563, speedFactor: 2.1915 } }),
      row({ number: 2, targetDays: 14, finishedAt: null, attempted: 73, solved: 55, solvedClean: 55, timeSeconds: 5106,
        ratePct: 75.34, avgSeconds: 69.9, daysUsed: 0.9, hintsTrackedCount: 2 }),
    ],
    changes: { cycle: 1, improved: 2, worsened: 16, bothSolved: 53, bothMissed: 2, faster: 52, slower: 21, sameTime: 0,
      muchFaster: 30, muchSlower: 5, savedSeconds: 6500, lostSeconds: 416,
      bucketsNow: { fast: 30, medium: 35, slow: 8 }, bucketsThen: { fast: 10, medium: 40, slow: 23 } },
    forecast: { basisCycle: 1, sample: 73, timeRatio: 0.4563, basisTotalSeconds: 51379, spentSeconds: 5106, openCount: 315,
      remainingSeconds: 18338, projectedTotalSeconds: 23444, goalRatio: 0.5, goalReached: true },
    days: [{ date: '2026-11-09', attempted: 10, solved: 8, timeSeconds: 700 }, { date: '2026-11-10', attempted: 63, solved: 47, timeSeconds: 4406 }],
    hintsTrackedSince: '2026-11-10T17:34:00Z',
    hints: { tracked: 2, untracked: 71, solvedNoHint: 1, solvedHint1: 1, solvedHint2: 0, solvedHint3: 0, missedNoHint: 0, missedWithHint: 0 },
    hintChanges: null,
    timeBuckets: { fast: 30, medium: 35, slow: 8 },
    sameBucketsByCycle: [{ cycle: 1, fast: 10, medium: 40, slow: 23, missing: 0 }, { cycle: 2, fast: 30, medium: 35, slow: 8, missing: 0 }],
    slowest: [{ bookPuzzleId: 34885, bookId: 7, label: 'Exercise 26', secondsNow: 355, secondsPrev: 130, solvedNow: false, cycles: 2 }],
    alwaysMissedCount: 2,
    alwaysMissed: [{ bookPuzzleId: 35000, bookId: 7, label: '', secondsNow: 90, secondsPrev: 100, solvedNow: false, cycles: 2 }],
    ...over,
  });

  /** `chain`: mit dem echten connectivityInterceptor und einem steuerbaren ServerRestartService (Deploy-Fälle). */
  function make(p: WoodpeckerPlan, translations?: TranslationObject, chain = false) {
    TestBed.configureTestingModule({
      imports: [WoodpeckerStatsPanelComponent],
      providers: [
        chain ? provideHttpClient(withInterceptors([connectivityInterceptor])) : provideHttpClient(),
        provideHttpClientTesting(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        ...(chain ? [{ provide: ServerRestartService, useClass: TestServerRestartService }] : []),
      ],
    });
    const t = TestBed.inject(TranslateService);
    if (translations) t.setTranslation('en', translations);
    t.use('en');   // Sprache im Spec selbst festlegen (Prozent-/Zahlschreibweise)
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(WoodpeckerStatsPanelComponent);
    fixture.componentRef.setInput('plan', p);
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  }

  const expectStats = () => http.expectOne(r => r.url === '/api/woodpecker/3/stats');

  afterEach(() => http.verify());

  const cells = (row: Element | null | undefined) => Array.from(row?.children ?? []).map(c => c.textContent!.trim());
  /** Leerraum aus dem Template (Zeilenumbrüche zwischen Beschriftung, Zahl und Klammer) zu einem Leerzeichen. */
  const squash = (t: string) => t.replace(/\s+/g, ' ');

  it('lädt sofort, zeigt erst den Ladebalken, dann ganz oben die Übersicht: Zeit und Quote bisher gegen dieselben Aufgaben in Zyklus 1', () => {
    make(plan(73), { woodpecker: { overview: { now: 'so far', correct: 'correct' }, panel: { colTime: 'time', colCycle: 'C{{k}}' } } });
    const req = expectStats();
    expect(req.request.params.has('utcOffsetMinutes')).toBeTrue();
    expect(el.querySelector('mat-progress-bar')).not.toBeNull();
    expect(el.querySelector('.wps-top')).toBeNull();
    req.flush(stats2());
    fixture.detectChanges();
    expect(el.querySelector('.wps')!.firstElementChild?.classList).toContain('wps-top');   // die Übersicht steht zuoberst
    const table = el.querySelector('.wps-top table.wps-overview')!;
    expect(cells(table.querySelector('thead tr'))).toEqual(['', 'so far', 'C1']);
    expect(cells(table.querySelector('.wps-ov-time'))).toEqual(['time', '1:25:06', '3:06:30']);
    const rate = cells(table.querySelector('.wps-ov-rate'));
    expect(rate[0]).toBe('correct');
    expect(rate.slice(1).map(digits)).toEqual(['75', '95']);     // Prozentpunkte, nie 0,75
    expect(el.querySelector('.wps-ov-note')?.textContent).toContain('woodpecker.overview.sameNote');
    expect(el.querySelector('.wps-ov-partial')).toBeNull();      // 73 gemeinsam = 73 bearbeitet: nichts zu erklären
  });

  it('Übersicht „je Tag“: das Tagesziel mit den Zahlen aus /stats — „heute n von Soll“ und woraus das Soll entsteht', () => {
    const p = plan(70);                       // Plan: 70, /stats: 73
    p.cycles[1].deadline = noonIn(12);        // 13 Kalendertage inkl. heute
    make(p, { woodpecker: { overview: { todayLabel: 'today' }, daily: DAILY } });
    expectStats().flush(stats2({ days: [{ date: '2020-01-01', attempted: 61, solved: 45, timeSeconds: 4000 }, { date: todayYmd(), attempted: 12, solved: 10, timeSeconds: 1106 }] }));
    fixture.detectChanges();
    const day = el.querySelector('.wps-ov-day')!;
    // 388 − 73 = 315 offen; Soll = ⌈(315 + 12 heute) / 13⌉ = 26 — fest über den Tag, nicht mehr ⌈offen / Resttage⌉
    expect(cells(day.querySelector('.wps-ov-goal-row')).map(squash)).toEqual(['today:12 of 26', '(315+12:13)']);
    expect(day.classList).toContain('rh-dots');
    expect(day.children.length).toBe(1);   // Ziel + Herleitung sind EIN Kind: kein Trennpunkt dazwischen
    expect(day.querySelector('.wps-ov-goal-row')!.firstElementChild?.tagName.toLowerCase()).toBe('app-woodpecker-daily-goal');   // derselbe Baustein wie Kachel und Löser-Kopf
    expect(day.querySelector('.wdg-check')).toBeNull();          // nicht erreicht: kein Haken
    expect(day.querySelector('.wdg-done')).toBeNull();
  });

  it('Tagesziel erreicht: grüner Haken und „Tagesziel erreicht“ stehen auch im Fenster', () => {
    const p = plan(73);
    p.cycles[1].deadline = noonIn(12);
    make(p, { woodpecker: { overview: { todayLabel: 'today' }, daily: DAILY } });
    expectStats().flush(stats2({ days: [{ date: '2020-01-01', attempted: 43, solved: 30, timeSeconds: 3000 }, { date: todayYmd(), attempted: 30, solved: 25, timeSeconds: 2106 }] }));
    fixture.detectChanges();
    const goal = el.querySelector('.wps-ov-day app-woodpecker-daily-goal')!;
    expect(goal.querySelector('.wdg-done mat-icon.wdg-check')?.textContent?.trim()).toBe('check_circle');
    expect(goal.querySelector('.wdg-reached')?.textContent).toContain('goal reached');
    expect(goal.querySelector('.wdg-count')?.textContent?.trim()).toBe('30 of 27');   // ⌈(315 + 30) / 13⌉ = 27
    expect(el.querySelector('.wps-ov-how')?.textContent?.trim()).toBe('(315+30:13)');
  });

  it('heute noch nichts bearbeitet: „heute 0“ (letzter Tageseintrag ist älter); am letzten Tag ist alles Offene das Soll', () => {
    const p = plan(73);
    p.cycles[1].deadline = endOfToday();
    make(p, { woodpecker: { overview: { todayLabel: 'today' }, daily: DAILY } });
    expectStats().flush(stats2());   // Tage 9./10.11.2026
    fixture.detectChanges();
    expect(cells(el.querySelector('.wps-ov-day .wps-ov-goal-row')).map(squash)).toEqual(['today:0 of 315', '(315+0 last day)']);
  });

  it('Frist vorbei: „Frist überschritten“ + offen statt einer Soll-Zahl', () => {
    const p = plan(73);
    p.cycles[1].deadline = iso(-1);
    make(p);
    expectStats().flush(stats2());
    fixture.detectChanges();
    const day = el.querySelector('.wps-ov-day')!;
    expect(cells(day).map(squash)).toEqual(['woodpecker.overdue', 'woodpecker.stats.open', 'woodpecker.overview.todayLabel: 0']);
    expect(day.querySelector('.wps-late')).not.toBeNull();
    expect(day.querySelector('app-woodpecker-daily-goal')).toBeNull();   // nach der Frist kein Tagesziel
  });

  // 0.994.0, Wunsch 18.11.: „… und in Statistik oben ausgewiesen: noch x Puzzle bis z. B. 55 % erfüllt“.
  describe('Übersicht „Zeitplan“', () => {
    /** Mitternacht in n Tagen (Ortszeit): Beginn/Frist auf Tagesgrenzen, damit Tag k und D nicht von der Uhrzeit des
     *  Testlaufs abhängen. */
    const midnightIn = (n: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 0, 0, 0).toISOString(); };
    const SCHEDULE = { label: 'schedule', labelDay: 'schedule (day {{k}}/{{d}})', leftLong: '{{n}} more puzzles to {{pct}}',
      leftLongOne: '{{n}} more puzzle to {{pct}}', reachedPct: '{{pct}} reached', current: 'now {{pct}}' };
    const line = () => Array.from(el.querySelectorAll('.wps-ov-schedule .wsc > :not(.wsc-ok), .wps-ov-schedule .wsc-ok > *')).map(x => squash(x.textContent!.trim()));

    it('dahinter: eigene Zeile unter dem Tagesziel — „Zeitplan (Tag 8 von 14): noch 149 Aufgaben bis 57 %“, Zahlen aus /stats', () => {
      const p = plan(70);                       // Plan: 70, /stats: 73
      p.cycles[1].startedAt = midnightIn(-7);   // heute ist Tag 8
      p.cycles[1].deadline = midnightIn(7);     // 14 Kalendertage
      make(p, { woodpecker: { schedule: SCHEDULE } });
      expectStats().flush(stats2());
      fixture.detectChanges();
      // Soll = ⌈388 × 8 / 14⌉ = 222 (57 %); 73 bearbeitet → noch 149
      expect(line()).toEqual(['schedule (day 8/14):', '149 more puzzles to 57%']);
      const top = Array.from(el.querySelector('.wps-top')!.children).map(x => x.className);
      expect(top[top.length - 1]).toContain('wps-ov-schedule');                       // letzte Zeile der Übersicht …
      expect(top[top.length - 2]).toContain('wps-ov-day');                            // … direkt unter „je Tag“
      expect(el.querySelector('.wps-ov-schedule app-woodpecker-schedule .wsc-full')).not.toBeNull();   // derselbe Baustein, ausführlich
      expect(el.querySelector('.wps-ov-schedule .wsc-check')).toBeNull();
    });

    it('im Zeitplan: grüner Haken, „7 % erreicht“ und der aktuelle Stand', () => {
      const p = plan(73);
      p.cycles[1].startedAt = midnightIn(0);    // heute ist Tag 1
      p.cycles[1].deadline = midnightIn(14);
      make(p, { woodpecker: { schedule: SCHEDULE } });
      expectStats().flush(stats2());
      fixture.detectChanges();
      // Soll = ⌈388 × 1 / 14⌉ = 28 (7 %); 73 bearbeitet = 19 %
      expect(line()).toEqual(['schedule (day 1/14):', 'check_circle', '7% reached', '(now 19%)']);
      expect(el.querySelector('.wps-ov-schedule .wsc-done mat-icon.wsc-check')?.getAttribute('aria-hidden')).toBe('true');
    });

    it('Frist vorbei: ohne Tagesangabe — alles Offene bis 100 %', () => {
      const p = plan(73);
      p.cycles[1].startedAt = midnightIn(-16);
      p.cycles[1].deadline = midnightIn(-2);
      make(p, { woodpecker: { schedule: SCHEDULE } });
      expectStats().flush(stats2());
      fixture.detectChanges();
      expect(line()).toEqual(['schedule:', '315 more puzzles to 100%']);
      expect(el.querySelector('.wps-ov-day .wps-late')).not.toBeNull();   // „Frist überschritten“ steht weiter darüber
    });

    it('Zyklus 1: keine Zeitplan-Zeile (der Satz wächst noch)', () => {
      const p = plan(40, { currentCycle: 1, setSize: 40 });
      p.cycles = [{ number: 1, targetDays: 28, startedAt: midnightIn(-3), deadline: midnightIn(25), finishedAt: null, attempted: 40, solved: 30, timeSeconds: 2400 }];
      make(p, { woodpecker: { schedule: SCHEDULE } });
      expectStats().flush(stats2({ currentCycle: 1, setSize: 40, changes: null, forecast: null,
        cycles: [row({ finishedAt: null, attempted: 40, solved: 30, solvedClean: 30, timeSeconds: 2400, ratePct: 75, avgSeconds: 60, daysUsed: 3 })] }));
      fixture.detectChanges();
      expect(el.querySelector('.wps-top')).not.toBeNull();
      expect(el.querySelector('.wps-ov-schedule')).toBeNull();
      expect(el.querySelector('app-woodpecker-schedule')).toBeNull();
    });
  });

  it('mehrere frühere Zyklen: jüngster zuerst; kleinere Schnittmenge wird mit den Jetzt-Werten auf diesen Aufgaben ausgewiesen', () => {
    const p = plan(40, { currentCycle: 3, setSize: 100 });
    p.cycles = [p.cycles[0], { ...p.cycles[0], number: 2, targetDays: 14 }, { ...p.cycles[1], number: 3, targetDays: 7 }];
    make(p, { woodpecker: { overview: { partial: 'C{{k}} only {{n}}: {{time}} {{pct}}' }, panel: { colCycle: 'C{{k}}', olderShare: 'C{{k}} {{n}} {{pct}}' } } });
    const over = (cycle: number, count: number, secondsNow: number, secondsThen: number, now: number, then: number) => ({
      cycle, count, secondsNow, secondsThen, solvedNow: 0, solvedThen: 0, hintedNow: 0, hintedThen: 0,
      ratePctNow: now, ratePctThen: then, timeRatio: secondsNow / secondsThen, speedFactor: secondsThen / secondsNow });
    expectStats().flush(stats2({ currentCycle: 3, setSize: 100, changes: null, forecast: null, cycles: [
      row({ sameAsNow: over(1, 40, 2000, 5200, 75, 65) }),
      row({ number: 2, targetDays: 14, sameAsNow: over(2, 25, 1100, 1800, 72, 88) }),
      row({ number: 3, targetDays: 7, finishedAt: null, attempted: 40, solved: 30, solvedClean: 30, timeSeconds: 2000, ratePct: 75, avgSeconds: 50 }),
    ] }));
    fixture.detectChanges();
    const table = el.querySelector('table.wps-overview')!;
    expect(cells(table.querySelector('thead tr')).slice(1)).toEqual(['woodpecker.overview.now', 'C2', 'C1']);
    expect(cells(table.querySelector('.wps-ov-time')).slice(1)).toEqual(['33:20', '30:00', '1:26:40']);
    expect(cells(table.querySelector('.wps-ov-rate')).slice(1).map(digits)).toEqual(['75', '88', '65']);
    const partial = Array.from(el.querySelectorAll('.wps-ov-partial')).map(x => x.textContent!.trim());
    expect(partial.length).toBe(1);                                // nur Zyklus 2 (25 von 40)
    expect(partial[0].replace(/\s*%/, '%')).toBe('C2 only 25: 18:20 72%');
    // Abschnitt „Dieselben Aufgaben“: ältere Zyklen nur noch mit Anteil der Zeit (die Zeit selbst steht oben)
    expect(digits(el.querySelector('.wps-older')?.textContent)).toBe('1 40 38');
  });

  it('Abschnitt „Dieser Zyklus“ (vorher in der Kontext-Karte): Zählung ohne Quote, Tipps, Ø; Hochrechnung ohne „nötig je Tag“', () => {
    make(plan(73), { woodpecker: { stats: { solvedCount: '{{solved}}/{{done}}', avg: 'avg {{time}}', clean: 'clean {{n}}', hinted: 'hint {{n}}' } } });
    expectStats().flush(stats2({ cycles: [stats2().cycles[0], { ...stats2().cycles[1], solvedClean: 50, hinted: 6 }] }));
    fixture.detectChanges();
    const sec = el.querySelector('.wps-cycle')!;
    const rows = Array.from(sec.querySelectorAll('.wps-line'));
    expect(cells(rows[0])).toEqual(['55/73', 'clean 50', 'hint 6', 'avg 1:10']);   // 5106 s / 73
    expect(cells(rows[1])).toEqual(['woodpecker.stats.remaining', 'woodpecker.stats.pace', 'woodpecker.stats.etaOnTrack']);
    expect(sec.textContent).not.toContain('%');
    expect(el.querySelector('.wps-top')!.compareDocumentPosition(sec) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Abschnitt „Dieselben Aufgaben“: gemeinsame Zahl, Anteil der Zeit, Faktor und gelöst jetzt/damals — Zeiten und Quoten nur oben', () => {
    make(plan(73), { woodpecker: { panel: { sameCount: '{{n}} like C{{k}}', share: 'share {{pct}}', faster: 'x{{x}}', solvedNowThen: '{{now}}/{{then}}/{{n}}' } } });
    expectStats().flush(stats2());
    fixture.detectChanges();
    const same = el.querySelector('.wps-same')!;
    expect(same.querySelector('.wps-strong')?.textContent?.trim()).toBe('73 like C1');
    expect(digits(same.querySelector('.wps-share')?.textContent)).toBe('46');        // Prozentpunkte, nie 0,46
    expect(same.querySelector('.wps-share')?.classList).toContain('wps-ok');          // ≤ halbe Zeit
    expect(digits(same.querySelector('.wps-factor')?.textContent)).toBe('2 2');      // 2,2× / 2.2×
    expect(same.querySelector('.wps-solved-change')?.textContent?.trim()).toBe('55/69/73');
    expect(same.textContent).not.toContain('1:25:06');
    expect(same.textContent).not.toContain('3:06:30');
  });

  it('zeigt Wechsel, Zeitstufen, Hochrechnung mit Ziel, Tipps mit Stichtag, Verlauf und Sorgenkinder — keine Tageszeilen ab Zyklus 2', () => {
    make(plan(73));
    expectStats().flush(stats2());
    fixture.detectChanges();
    expect(el.querySelector('.wps-changes')?.textContent).toContain('woodpecker.panel.worsened');
    expect(el.querySelectorAll('.wps-buckets tbody tr').length).toBe(3);
    expect(el.querySelector('.wps-forecast')?.textContent).toContain('woodpecker.panel.goalReached');
    expect(el.querySelector('.wps-hints')?.textContent).toContain('woodpecker.panel.hintsSince');
    expect(el.querySelector('.wps-hints')?.textContent).toContain('woodpecker.panel.hintCompareLater');
    const hist = Array.from(el.querySelectorAll('.wps-history tbody tr'));
    expect(hist.length).toBe(2);
    // „Ohne Tipp“ nur, wenn ALLE Versuche des Zyklus Tipp-Daten haben — sonst „–“ statt einer vorgetäuschten Zahl.
    expect(hist[0].children[3].textContent?.trim()).toBe('–');
    expect(hist[0].children.length).toBe(7);   // Spalte „dieselben wie jetzt“ steht seit 2026-11-18 oben in der Übersicht
    expect(el.querySelector('.wps-days')).toBeNull();
    const links = Array.from(el.querySelectorAll('.wps-trouble a')).map(a => a.getAttribute('href'));
    expect(links).toEqual(['/puzzles/book/35000', '/puzzles/book/34885']);
    expect(el.querySelector('.wps-missed .wps-label')?.textContent).toContain('woodpecker.panel.puzzleFallback');
    expect(el.textContent).not.toContain('/8/8/');   // nie eine FEN
  });

  // Wunsch 04.12.2026 (Nutzerbeispiel: jetzt 253/73/5 gegen Zyklus 3 160/140/31): alle Zyklen der Reihe nach.
  it('Zeitstufen auf denselben Aufgaben: eine Spalte je Zyklus aufsteigend, der laufende zuletzt mit „jetzt“; „ohne Versuch“ nur bei Lücken', () => {
    make(plan(331, { currentCycle: 4 }), { woodpecker: { panel: { colCycle: 'C{{k}}', colNow: 'now', bucketFast: 'fast', bucketMedium: 'mid',
      bucketSlow: 'slow', bucketMissing: 'none', bucketsBasis: 'basis {{n}}' } } });
    expectStats().flush(stats2({ currentCycle: 4, cycles: [row({}), row({ number: 4, targetDays: 4, finishedAt: null, attempted: 331 })],
      sameBucketsByCycle: [
      { cycle: 1, fast: 60, medium: 180, slow: 91, missing: 0 },
      { cycle: 2, fast: 110, medium: 160, slow: 59, missing: 2 },
      { cycle: 3, fast: 160, medium: 140, slow: 31, missing: 0 },
      { cycle: 4, fast: 253, medium: 73, slow: 5, missing: 0 },
    ] }));
    fixture.detectChanges();
    const sec = el.querySelector('.wps-buckets-sec')!;
    expect(sec.querySelector('.wps-buckets-basis')?.textContent?.trim()).toBe('basis 331');
    const head = Array.from(sec.querySelectorAll('thead th')).map(c => c.textContent!.trim());
    expect(head).toEqual(['', 'C1', 'C2', 'C3', 'C4now']);
    expect(sec.querySelector('thead th:last-child .wps-now-tag')?.textContent).toBe('now');
    expect(cells(sec.querySelector('tr.wps-b-fast'))).toEqual(['fast', '60', '110', '160', '253']);
    expect(cells(sec.querySelector('tr.wps-b-medium'))).toEqual(['mid', '180', '160', '140', '73']);
    expect(cells(sec.querySelector('tr.wps-b-slow'))).toEqual(['slow', '91', '59', '31', '5']);
    expect(cells(sec.querySelector('tr.wps-b-missing'))).toEqual(['none', '–', '2', '–', '–']);
    expect(sec.querySelector('tbody th.wps-sticky')).not.toBeNull();             // Beschriftung klebt beim Scrollen
    expect(sec.parentElement?.querySelector('.wps-changes .wps-buckets')).toBeNull();   // nicht mehr im Wechsel-Abschnitt
    // Die Hochrechnung bleibt beim Vergleich mit dem Vorzyklus und sagt das in der Überschrift.
    expect(el.querySelector('.wps-forecast h3')?.textContent).toContain('woodpecker.panel.forecastTitle');
  });

  it('Zeitstufen-Tabelle: ohne Lücke keine Zeile „ohne Versuch“; ältere API ohne das Feld → keine Tabelle', () => {
    make(plan(73));
    expectStats().flush(stats2());
    fixture.detectChanges();
    expect(el.querySelector('.wps-buckets tr.wps-b-missing')).toBeNull();
    expect(el.querySelector('.wps-buckets-basis')?.textContent).toContain('woodpecker.panel.bucketsBasis');
    const { sameBucketsByCycle: _drop, ...old } = stats2();
    fixture.componentInstance.stats.set(old);
    fixture.detectChanges();
    expect(el.querySelector('.wps-buckets-sec')).toBeNull();
  });

  it('Zyklus 1: kein Vergleich und kein Soll — Übersicht nur mit „Bisher“, Tempo und heute; dazu je Tag (jüngste zuerst) und Zeitstufen', () => {
    const c1 = { ...plan(0).cycles[0], startedAt: iso(-3), deadline: iso(25), finishedAt: null };
    make(plan(5, { currentCycle: 1, cycles: [c1] }));
    expectStats().flush(stats2({
      currentCycle: 1, cycles: [row({ finishedAt: null, attempted: 73, solved: 55, timeSeconds: 5106 })], changes: null, forecast: null,
      hints: { tracked: 0, untracked: 73, solvedNoHint: 0, solvedHint1: 0, solvedHint2: 0, solvedHint3: 0, missedNoHint: 0, missedWithHint: 0 },
      alwaysMissedCount: 0, alwaysMissed: [],
    }));
    fixture.detectChanges();
    const table = el.querySelector('table.wps-overview')!;
    expect(cells(table.querySelector('thead tr'))).toEqual(['', 'woodpecker.overview.now']);   // keine früheren Zyklen
    expect(cells(table.querySelector('.wps-ov-time'))[1]).toBe('1:25:06');
    expect(el.querySelector('.wps-ov-note')).toBeNull();
    expect(cells(el.querySelector('.wps-ov-day')).map(squash)).toEqual(['woodpecker.stats.pace', 'woodpecker.overview.todayLabel: 0']);
    expect(el.querySelector('.wps-ov-day app-woodpecker-daily-goal')).toBeNull();   // Zyklus 1: kein Soll
    expect(el.querySelector('.wps-cycle')?.textContent).toContain('woodpecker.stats.projection');
    expect(el.querySelector('.wps-same')).toBeNull();
    expect(el.querySelector('.wps-forecast')).toBeNull();
    expect(el.querySelector('.wps-history')).toBeNull();
    const days = Array.from(el.querySelectorAll('.wps-days tbody tr'));
    expect(days.length).toBe(2);
    expect(digits(days[0].children[1].textContent)).toBe('63');
    expect(el.querySelector('.wps-hint-table')).toBeNull();   // keine Tipp-Daten → keine Tipp-Tabelle
    expect(el.querySelector('.wps-buckets-line')).not.toBeNull();
  });

  it('ohne Versuch im Zyklus: Leerzustand statt Nullen — die Übersicht nennt trotzdem das Tagesziel („heute 0 von Soll“)', () => {
    const p0 = plan(0);
    p0.cycles[1].deadline = noonIn(12);
    make(p0, { woodpecker: { overview: { todayLabel: 'today' }, daily: DAILY } });
    expectStats().flush(stats2({ days: [], changes: null, forecast: null,
      cycles: [row({}), row({ number: 2, attempted: 0, solved: 0, solvedClean: 0, timeSeconds: 0, ratePct: null, avgSeconds: null })] }));
    fixture.detectChanges();
    expect(el.querySelector('.wps-empty')).not.toBeNull();
    expect(el.querySelector('.wps-sec')).toBeNull();
    const table = el.querySelector('table.wps-overview')!;
    expect(cells(table.querySelector('.wps-ov-time'))[1]).toBe('–');   // keine vorgetäuschte 0:00
    expect(cells(table.querySelector('.wps-ov-rate'))[1]).toBe('–');
    expect(cells(el.querySelector('.wps-ov-day .wps-ov-goal-row')).map(squash)).toEqual(['today:0 of 30', '(388+0:13)']);   // ⌈388 / 13⌉
  });

  it('Fehler: app-load-error mit Wiederholen, der Strom lebt danach weiter', () => {
    make(plan(73));
    expectStats().flush('x', { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).not.toBeNull();
    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    expectStats().flush(stats2());
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelector('.wps-same')).not.toBeNull();
  });

  it('lädt nach einer gemeldeten Aufgabe neu — entprellt, ein Abruf für mehrere Meldungen', fakeAsync(() => {
    make(plan(73));
    expectStats().flush(stats2());
    fixture.componentRef.setInput('plan', plan(74));
    fixture.detectChanges();
    tick(WOODPECKER_STATS_DEBOUNCE_MS / 2);
    fixture.componentRef.setInput('plan', plan(75));
    fixture.detectChanges();
    http.expectNone(r => r.url === '/api/woodpecker/3/stats');
    tick(WOODPECKER_STATS_DEBOUNCE_MS);
    expectStats().flush(stats2());
    // Gleicher Stand (z. B. neues Planobjekt nach „Weiter“) lädt nicht neu.
    fixture.componentRef.setInput('plan', plan(75));
    fixture.detectChanges();
    tick(WOODPECKER_STATS_DEBOUNCE_MS * 2);
    http.expectNone(r => r.url === '/api/woodpecker/3/stats');
  }));

  it('am Handy (390 px) läuft die Seite nicht waagerecht über — Tabellen scrollen im eigenen Kasten', () => {
    make(plan(73));
    expectStats().flush(stats2());
    fixture.detectChanges();
    el.style.display = 'block';
    el.style.width = '390px';
    document.body.appendChild(el);
    const wps = el.querySelector('.wps') as HTMLElement;
    expect(wps.scrollWidth).toBeLessThanOrEqual(wps.clientWidth + 1);
    el.remove();
  });

  it('Übersicht in Lesegröße: Werte so groß wie die Tageszeile, „Bisher“ halbfett, frühere Zyklen leise (d13)', () => {
    make(plan(73));
    expectStats().flush(stats2());
    fixture.detectChanges();
    const style = (sel: string) => getComputedStyle(el.querySelector(sel)!);
    expect(style('.wps-overview td').fontSize).toBe(style('.wps-ov-day').fontSize);
    expect(style('.wps-overview thead th:nth-child(2)').fontWeight).toBe('600');
    expect(style('.wps-overview thead th:nth-child(3)').fontWeight).toBe('400');
  });

  // Wunsch 30.11.: während eines Redeploys stand hier „Could not load … (HTTP 502)“.
  describe('Server startet neu (Deploy)', () => {
    const restart = () => TestBed.inject(ServerRestartService) as TestServerRestartService;

    it('502 vom Proxy → „Update wird eingespielt“ statt Fehler; Server zurück → Statistik lädt von selbst', fakeAsync(() => {
      make(plan(73), undefined, true);
      expectStats().flush('<html>502 Bad Gateway</html>', { status: 502, statusText: 'Bad Gateway' });
      flushMicrotasks();                         // Host-Probe (version.json) antwortet → Neustart bestätigt
      fixture.detectChanges();
      expect(restart().waiting()).toBeTrue();
      expect(el.querySelector('app-load-error [role="status"]')?.textContent).toContain('common.serverRestart.title');
      expect(el.querySelector('app-load-error [role="alert"]')).toBeNull();
      expect(el.textContent).not.toContain('common.loadFailed');

      advance(restart(), SERVER_RESTART_POLL_MS[0]);
      http.expectNone(r => r.url === '/api/woodpecker/3/stats');   // noch nicht zurück → kein neuer Abruf
      restart().up = true;
      advance(restart(), SERVER_RESTART_POLL_MS[1]);
      fixture.detectChanges();
      expectStats().flush(stats2());
      fixture.detectChanges();
      expect(restart().waiting()).toBeFalse();
      expect(el.querySelector('app-load-error')).toBeNull();
      expect(el.querySelector('.wps-same')).not.toBeNull();
    }));

    it('500 bleibt ein Fehler mit „Erneut versuchen“, kein Warten', fakeAsync(() => {
      make(plan(73), undefined, true);
      expectStats().flush('x', { status: 500, statusText: 'err' });
      fixture.detectChanges();
      expect(restart().waiting()).toBeFalse();
      expect(el.querySelector('app-load-error [role="alert"]')?.textContent).toContain('common.loadFailed');
      advance(restart(), 60_000);
      http.expectNone(r => r.url === '/api/woodpecker/3/stats');
    }));
  });

  it('„Ansehen“ in den Listen ist bei grobem Zeiger mindestens 44 × 44 px groß', () => {
    make(plan(73));
    http.match(() => true);
    const rule = coarseRuleFor('.wps-list', ' a');
    expect(rule?.style.minHeight).toBe('44px');
    expect(rule?.style.minWidth).toBe('44px');
  });
});
