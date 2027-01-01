import { TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject, of } from 'rxjs';
import { AnalysisJobsComponent } from './analysis-jobs.component';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { AuthService } from '../../core/auth.service';
import { SHOW_HIDDEN_JOBS_KEY } from './analysis-jobs.component';
import { inFrame } from '../../testing/phone-frame';
import { useRealTranslations } from '../../testing/real-translations';
import { clickCenter, clickFreeSpot, expectWholeTileClickable } from '../../testing/tile-hit';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('AnalysisJobsComponent', () => {
  afterEach(() => localStorage.removeItem(SHOW_HIDDEN_JOBS_KEY));
  async function make() {
    await TestBed.configureTestingModule({
      imports: [AnalysisJobsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(AnalysisJobsComponent);
    fixture.detectChanges();
    return { fixture, c: fixture.componentInstance, http: TestBed.inject(HttpTestingController) };
  }

  const job = (id: number, extra: object = {}) => ({
    id, fen: START, title: null, engineId: 'eei_bg', targetDepth: 30, multiPv: 2, status: 'paused', reachedDepth: 18,
    resultJson: '{"time":5,"depth":18,"nodes":100,"pvs":[{"depth":18,"cp":25,"moves":["e2e4","e7e5"]},{"depth":18,"cp":10,"moves":["d2d4"]}]}',
    secondsSpent: 125, lastError: null, createdAt: '2026-08-26T10:00:00Z', updatedAt: '2026-08-26T10:02:00Z', lastRunAt: null, finishedAt: null, ...extra,
  });

  it('der ganze Kopf eines Auftrags ist EIN echter Knopf; Links und Symbolknöpfe bleiben eigene Ziele (K14)', async () => {
    localStorage.setItem(SHOW_HIDDEN_JOBS_KEY, '1');
    const { fixture, c, http } = await make();
    http.expectOne('/api/analysis-jobs?includeHidden=true').flush([
      job(1), job(2, { hidden: { kind: 'comparison', comparisonId: 77, ply: 23, origin: null } })]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const heads = Array.from(el.querySelectorAll('.job-head'));
    const opener = (i: number) => heads[i].querySelector('button.job-open') as HTMLButtonElement;
    expect(heads.length).toBe(2);
    heads.forEach((h, i) => expectWholeTileClickable(h, opener(i)));
    expect(heads[0].getAttribute('role')).withContext('kein Knopf im Knopf').toBeNull();
    expect(opener(0).getAttribute('aria-expanded')).toBe('false');

    clickFreeSpot(heads[0], opener(0));
    fixture.detectChanges();
    expect(c.expandedId).toBe(1);
    expect(opener(0).getAttribute('aria-expanded')).toBe('true');

    const remove = spyOn(c, 'remove');
    clickCenter(heads[0].querySelectorAll('button:not(.job-open)')[1]);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(c.expandedId).withContext('Löschen klappt nicht zu').toBe(1);
  });

  it('Kopf: Zurück-Pfeil vor dem Titel führt zum Analysebrett; Auftragskopf folgt der Rundung der Karte (d16)', async () => {
    const { fixture, c, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([job(1)]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const back = el.querySelector('h1')!.previousElementSibling!;
    expect(back.getAttribute('href')).toBe('/analysis');
    expect(back.getAttribute('aria-label')).toBe('analysisJobs.toAnalysis');
    expect(el.querySelectorAll('.head-actions a').length).toBe(1);
    const open = el.querySelector('.job-head [aria-label="analysisJobs.openInBoard"] mat-icon')!;
    expect(open.textContent).withContext('bleibt im selben Tab').toBe('biotech');
    const head = getComputedStyle(el.querySelector('.job-head')!), radius = getComputedStyle(el.querySelector('.job')!).borderTopLeftRadius;
    expect(radius).not.toBe('0px');
    expect([head.borderTopLeftRadius, head.borderBottomLeftRadius]).toEqual([radius, radius]);
    c.toggle(c.jobs[0]);
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect([head.borderTopLeftRadius, head.borderBottomLeftRadius]).toEqual([radius, '0px']);
  });

  it('Zug im Titel steht in der Schreibweise der Sprache, nicht englisch', async () => {
    const { fixture, http } = await make();
    await useRealTranslations('de');
    http.expectOne('/api/analysis-jobs').flush([job(1, { title: 'Testdorf – Musterstadt · 15s Ne5' }), job(2)]);
    fixture.detectChanges();
    const titles = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button.job-open'), b => b.textContent!.replace(/\s+/g, ' ').trim());
    expect(titles).toEqual(['Testdorf – Musterstadt · 15… Se5', 'Ohne Titel']);
  });

  it('Grund einer Pause steht in der Oberflächensprache; Abzeichen auf E-Ink mit Rahmen', async () => {
    const { fixture, http } = await make();
    await useRealTranslations('en');
    http.expectOne('/api/analysis-jobs').flush([job(1, { lastError: 'Engine nicht (mehr) registriert' })]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.job-error')!.textContent).toContain('The engine is not registered (any more)');
    document.documentElement.classList.add('eink');
    try { expect(getComputedStyle(el.querySelector('.status')!).borderTopWidth).toBe('1px'); }
    finally { document.documentElement.classList.remove('eink'); }
  });

  it('Antworten in umgekehrter Reihenfolge: es gilt die zuletzt gestellte Frage', async () => {
    const { c, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([job(1)]);
    c.load(true);
    const poll = http.expectOne('/api/analysis-jobs');
    c.setShowHidden(true);
    http.expectOne('/api/analysis-jobs?includeHidden=true').flush([job(1), job(2)]);
    if (!poll.cancelled) poll.flush([job(1)]);
    expect(c.jobs.map(j => j.id)).toEqual([1, 2]);
  });

  it('ein gelöschter Auftrag kommt mit einer noch offenen Nachfrage nicht zurück', async () => {
    const { c, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([job(1), job(2)]);
    spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(true));
    c.load(true);
    const poll = http.expectOne('/api/analysis-jobs');
    c.remove(c.jobs[0]);
    http.expectOne(r => r.method === 'DELETE').flush(null);
    if (!poll.cancelled) poll.flush([job(1), job(2)]);
    expect(c.jobs.map(j => j.id)).toEqual([2]);
  });

  it('keeps the intro to one sentence and puts the rest behind the help hint next to the title (d2-rk-analysis-jobs-intro)', async () => {
    const { fixture, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1 app-help-hint')).withContext('ⓘ neben dem Titel').not.toBeNull();
    expect(el.querySelector('h1 app-help-hint button')?.getAttribute('aria-label')).toBe('analysisJobs.introMore');
    expect(el.querySelector('p.intro')?.textContent?.trim()).toBe('analysisJobs.intro');
  });

  it('blasst die Hinweiszeile des Leerzustands nicht ein zweites Mal ab (a1-rk-leer-hinweis-blass)', async () => {
    const { fixture, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const box = el.querySelector('.empty-state') as HTMLElement;
    const hint = box.querySelector('p.muted') as HTMLElement;
    expect(hint).withContext('Hinweiszeile').not.toBeNull();
    // Gleiche Farbe wie die Leerzustands-Fläche (die schon 60 % trägt), kleiner gesetzt.
    expect(getComputedStyle(hint).color).toBe(getComputedStyle(box).color);
    expect(parseFloat(getComputedStyle(hint).fontSize)).toBeLessThan(parseFloat(getComputedStyle(box).fontSize));
  });

  it('lässt 12 px Luft zwischen Kopfknöpfen und Einleitung (a1-rk-jobs-kopf-handy)', async () => {
    const { fixture, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();
    expect(getComputedStyle((fixture.nativeElement as HTMLElement).querySelector('p.intro')!).marginTop).toBe('12px');
  });

  it('lists jobs with status, depth and the main-line evaluation', async () => {
    const { fixture, c, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([job(1), job(2, { status: 'done', resultJson: null })]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();

    expect(c.jobs.length).toBe(2);
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('analysisJobs.status.paused');
    const meta = fixture.nativeElement.querySelector('.job-meta') as HTMLElement;
    expect(meta.classList).toContain('rh-dots');
    expect(meta.textContent).not.toContain('·');
    expect(Array.from(meta.children).map(x => x.textContent!.trim()))
      .toEqual(['analysisJobs.depthOf', 'analysisJobs.lines', '2:05', '20 kN/s', '+0.25']);
    expect(text).toContain('+0.25');          // Bewertung der Hauptvariante aus der gespeicherten Zeile
    expect(text).toContain('2:05');           // 125 s Rechenzeit
    expect(c.evalOf(c.jobs[1])).toBeNull();   // ohne Ergebnis keine Bewertung
  });

  for (const lang of ['en', 'de', 'hr', 'hu']) {
    it(`aufgeklappt (${lang}): Zugrecht statt FEN, Grund am gesperrten Knopf, Luft unter dem Kopf, Beschriftungen ungekürzt`, async () => {
      const { fixture, c, http } = await make();
      const tr = await useRealTranslations(lang);
      http.expectOne('/api/analysis-jobs').flush([job(1)]);
      http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
      c.toggle(c.jobs[0]);
      const el = fixture.nativeElement as HTMLElement;
      document.body.appendChild(el);
      try {
        const refresh = async () => { fixture.componentRef.changeDetectorRef.markForCheck(); fixture.detectChanges(); await Promise.resolve(); fixture.detectChanges(); };
        await refresh();
        expect(el.textContent).not.toContain(START);
        expect(el.querySelector('.side')!.textContent).toBe(tr.instant('common.whiteToMove'));
        const apply = Array.from(el.querySelectorAll<HTMLButtonElement>('.edit button')).find(x => x.textContent!.includes(tr.instant('analysisJobs.apply')))!;
        expect(el.querySelector('.reason')!.textContent).toBe(tr.instant('analysisJobs.changeFirst'));
        expect(apply.disabled).toBeTrue();
        // d16-rk-auftrag-uebernehmen-grund-abseits: der Grund gehört zum Knopf, nicht unter die ganze Zeile
        const r = (x: Element) => x.getBoundingClientRect(), why = el.querySelector('.reason')!;
        expect(why.parentElement).toBe(apply.parentElement);
        expect(r(why).left).toBeCloseTo(r(apply).left, 0);
        expect(r(why).top - r(apply).bottom).toBeGreaterThanOrEqual(0);
        expect(r(why).top - r(apply).bottom).toBeLessThanOrEqual(8);
        const field = r(el.querySelector('.num')!);
        if (r(apply).top < field.bottom) expect((r(apply).top + r(apply).bottom) / 2).withContext('Knopf mittig zum Feld').toBeCloseTo((field.top + field.bottom) / 2, 0);
        const head = el.querySelector('.job-head')!.getBoundingClientRect().bottom;
        for (const sel of ['.board', '.detail']) {
          expect(el.querySelector(sel)!.getBoundingClientRect().top - head).withContext(sel).toBeGreaterThanOrEqual(11);
        }
        const labels = Array.from(el.querySelectorAll<HTMLElement>('.num mat-label')).map(l => l.closest('label')!);
        expect(labels.length).toBe(2);
        for (const l of labels) expect(l.scrollWidth).withContext(`${lang}: ${l.textContent}`).toBeLessThanOrEqual(l.clientWidth);
        inFrame(el, 360, root => {
          const nums = Array.from(root.querySelectorAll<HTMLElement>('.num'));
          expect(nums.length).toBe(2);
          expect(nums[0].getBoundingClientRect().top).withContext('nebeneinander bei 360 px').toBe(nums[1].getBoundingClientRect().top);
          for (const l of nums.map(n => n.querySelector('mat-label')!.closest('label')!)) {
            expect(l.scrollWidth).withContext(`360 px ${lang}: ${l.textContent}`).toBeLessThanOrEqual(l.clientWidth);
          }
        });
        c.editDepth = 40;
        await refresh();
        expect(el.querySelector('.reason')).toBeNull();
        expect(apply.disabled).toBeFalse();
      } finally { el.remove(); }
    });
  }

  it('Zieltiefe außerhalb der üblichen Auswahl (22) steht im Feld und in der Liste (Durchklicken 31.12.2026)', async () => {
    const { fixture, c, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([job(1, { targetDepth: 22 }), job(2)]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    c.toggle(c.jobs[0]);
    fixture.detectChanges();
    await new Promise(r => setTimeout(r)); // ngModel setzt seinen Wert einen Schritt später; whenStable wartet hier auf die Abfrage im Sekundentakt
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.num mat-select')!.textContent!.trim()).toBe('22');
    expect(c.depthOptions.slice(0, 3)).toEqual([20, 22, 24]);
    c.toggle(c.jobs[1]);
    expect(c.depthOptions).not.toContain(22);
  });

  it('einspaltig steht das Brett mittig', () => {
    const css = ((AnalysisJobsComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('').replace(/\s/g, '');
    expect(css.slice(css.indexOf('@media(max-width:768px)'))).toMatch(/max-width:320px;margin-inline:auto/);
  });

  it('shows speed in kN/s, offers engine switch + restart, and hands engine/params to the board', async () => {
    const { fixture, c, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([job(1, { status: 'running' })]);
    http.expectOne('/api/engine/external').flush({
      hasCredentials: true, tokenInvalid: false, backgroundEngineIds: ['eei_bg'],
      engines: [{ id: 'eei_bg', name: 'Hintergrund', maxThreads: 12, maxHash: 8192 },
                { id: 'eei_live', name: 'Live', maxThreads: 12, maxHash: 4096 }],
    });
    fixture.detectChanges();

    // 100 Knoten in 5 ms → 20.000 N/s → 20 kN/s
    expect(c.speedOf(c.jobs[0])).toBe('20 kN/s');
    expect(c.nodesOf(c.jobs[0])).toBe('0 kN');
    expect(fixture.nativeElement.textContent).toContain('20 kN/s');

    c.toggle(c.jobs[0]);
    fixture.detectChanges();
    expect(c.editEngineId).toBe('eei_bg');
    expect(c.dirty(c.jobs[0])).toBeFalse();
    c.editEngineId = 'eei_live';
    expect(c.dirty(c.jobs[0])).toBeTrue();
    c.save(c.jobs[0]);
    const put = http.expectOne('/api/analysis-jobs/1');
    expect(put.request.body).toEqual({ targetDepth: 30, multiPv: 2, engineId: 'eei_live' });
    put.flush(job(1, { engineId: 'eei_live', status: 'queued' }));

    c.restart(c.jobs[0]);
    const rst = http.expectOne('/api/analysis-jobs/1/restart');
    expect(rst.request.method).toBe('POST');
    rst.flush(job(1, { status: 'queued' }));

    const nav = spyOn((c as any).router, 'navigate');
    c.openInBoard(c.jobs[0]);
    expect(nav).toHaveBeenCalledWith(['/analysis'],
      { queryParams: { fen: START, engine: 'eei_bg', depth: 30, lines: 2 } });
  });

  it('while running it shows the live depth and the live speed, not the stored one', async () => {
    const { fixture, c, http } = await make();
    // Fortsetzung: Ergebnis von Tiefe 18, die Engine rechnet gerade erst wieder bei 7 hoch.
    http.expectOne('/api/analysis-jobs').flush([job(1, { status: 'running', currentDepth: 7, currentNps: 5_400_000 })]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('analysisJobs.runningAt');       // „rechnet bei 7"
    expect(c.speedOf(c.jobs[0])).toBe('5.400 kN/s');        // laufender Wert, NICHT die 20 kN/s des Ergebnisses

    // Pausiert der Auftrag, zählt wieder das gespeicherte Ergebnis.
    c.jobs = [{ ...c.jobs[0], status: 'paused', currentDepth: 0, currentNps: 0 } as any];
    expect(c.speedOf(c.jobs[0])).toBe('20 kN/s');
  });

  it('zeigt „rechnet seit X min an Tiefe N“ samt Lebenszeichen, wenn eine Tiefe lange dauert (1.147.0)', async () => {
    const { fixture, c, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([job(1, { status: 'running', targetDepth: 20, reachedDepth: 14, currentDepth: 14 })]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="job-liveness"]')).toBeNull();   // ohne Live-Stand nichts

    (c as any).liveById = new Map([[1, { id: 1, depth: 14, nps: 0, seconds: 900, topDepth: 14, topDepthSeconds: 725, heartbeats: 48, signalAgeSeconds: 4 }]]);
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(c.livenessOf(c.jobs[0])).toEqual({ depth: 15, minutes: 12, signalSeconds: 4 });
    const row = fixture.nativeElement.querySelector('[data-testid="job-liveness"]') as HTMLElement;
    expect(row.textContent).toContain('analysisJobs.stillAt');
    expect(row.textContent).toContain('analysisJobs.signal');
  });

  it('polls the live values every second and keeps the clock ticking between two answers', fakeAsync(() => {
    TestBed.configureTestingModule({
      imports: [AnalysisJobsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(AnalysisJobsComponent);
    const c = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/analysis-jobs').flush([job(1, { status: 'running', currentDepth: 7, currentNps: 5_400_000 })]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();

    tick(1000);
    http.expectOne('/api/analysis-jobs/live').flush([{ id: 1, depth: 21, nps: 4_300_000, seconds: 200 }]);
    fixture.detectChanges();
    expect(c.depthNowOf(c.jobs[0])).toBe(21);                 // laufender Stand schlägt den der Liste
    expect(c.speedOf(c.jobs[0])).toBe('4.300 kN/s');
    expect(fixture.nativeElement.textContent).toContain('3:20');

    // Nächste Sekunde: die Uhr läuft schon weiter, BEVOR die Antwort da ist
    tick(1000);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('3:21');
    http.expectOne('/api/analysis-jobs/live').flush([]);       // Lauf zu Ende → zurück auf den gespeicherten Stand
    fixture.detectChanges();
    expect(c.elapsedOf(c.jobs[0])).toBe('2:05');
    expect(c.depthNowOf(c.jobs[0])).toBe(7);

    discardPeriodicTasks();
  }));

  it('expanding shows the stored lines as SAN and saving sends the new target', async () => {
    const { fixture, c, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([job(1)]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();

    c.toggle(c.jobs[0]);
    fixture.detectChanges();
    expect(c.expandedId).toBe(1);
    expect(c.linesOf(c.jobs[0]).map(l => l.san)).toEqual(['1. e4 e5', '1. d4']);
    expect(fixture.nativeElement.textContent).toContain('1. e4 e5');

    c.editDepth = 40;
    c.save(c.jobs[0]);
    const put = http.expectOne('/api/analysis-jobs/1');
    expect(put.request.body).toEqual({ targetDepth: 40, multiPv: 2, engineId: 'eei_bg' });
    put.flush(job(1, { targetDepth: 40, status: 'queued' }));
    expect(c.jobs[0].targetDepth).toBe(40);
  });

  /** Codereview 2026-09-29, A4-001: ein Auftrag auf der Haus-Engine (Punktepartie, „Partie analysieren“) rechnet auf
   *  fremder Rechenzeit — die Seite bot trotzdem Tiefe bis 60, 5 Linien und einen Engine-Wechsel an. */
  const engines = {
    hasCredentials: true, tokenInvalid: false, backgroundEngineIds: ['eei_bg'],
    engines: [{ id: 'eei_bg', name: 'Hintergrund', maxThreads: 12, maxHash: 8192 }],
  };

  it('a house-engine job hides depth, lines and engine for non-admins; restart stays', async () => {
    const { fixture, c, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([job(1, { houseEngine: true })]);
    http.expectOne('/api/engine/external').flush(engines);
    fixture.detectChanges();

    c.toggle(c.jobs[0]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.job-body mat-select').length).toBe(0);
    expect(el.querySelector('.job-body .house-hint')?.textContent).toContain('analysisJobs.houseEngineHint');
    expect(el.textContent).not.toContain('analysisJobs.apply');
    expect(el.textContent).toContain('analysisJobs.restart');

    c.editDepth = 60;
    c.save(c.jobs[0]);
    http.expectNone('/api/analysis-jobs/1');
  });

  it('an admin keeps the controls on a house-engine job', async () => {
    const { fixture, c, http } = await make();
    spyOnProperty(TestBed.inject(AuthService), 'isAdmin', 'get').and.returnValue(true);
    http.expectOne('/api/analysis-jobs').flush([job(1, { houseEngine: true })]);
    http.expectOne('/api/engine/external').flush(engines);
    fixture.detectChanges();

    c.toggle(c.jobs[0]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.job-body mat-select').length).toBe(3);
    expect(el.querySelector('.job-body .house-hint')).toBeNull();

    c.editDepth = 40;
    c.save(c.jobs[0]);
    const put = http.expectOne('/api/analysis-jobs/1');
    expect(put.request.body).toEqual({ targetDepth: 40, multiPv: 2, engineId: 'eei_bg' });
    put.flush(job(1, { houseEngine: true, targetDepth: 40, status: 'queued' }));
  });

  /** Loeschen fragt ueber den Material-Dialog (ConfirmService) statt window.confirm (Codereview W5 F4-013). */
  it('remove: asks via ConfirmService — declined sends no DELETE, confirmed deletes', async () => {
    const { c, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([job(1), job(2)]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    const native = spyOn(window, 'confirm').and.returnValue(true);
    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(false));

    c.remove(c.jobs[0]);
    expect(ask).toHaveBeenCalledWith('analysisJobs.deleteConfirm');
    http.expectNone(r => r.method === 'DELETE');
    expect(c.jobs.length).toBe(2);

    ask.and.returnValue(of(true));
    c.remove(c.jobs[0]);
    http.expectOne({ method: 'DELETE', url: '/api/analysis-jobs/1' }).flush(null);
    expect(c.jobs.map(j => j.id)).toEqual([2]);
    expect(native).not.toHaveBeenCalled();
  });

  /** Wunsch 05.12.2026: ein Zugvergleich hing auf einer langsamen Engine und war in der Liste nicht zu finden. */
  it('„Versteckte Aufträge einblenden“: lädt mit includeHidden, merkt sich die Wahl je Gerät und lädt ohne wieder', async () => {
    const { fixture, c, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();
    const box = (fixture.nativeElement as HTMLElement).querySelector('.show-hidden mat-checkbox');
    expect(box?.textContent).toContain('analysisJobs.showHidden');
    expect(c.showHidden).toBeFalse();

    c.setShowHidden(true);
    http.expectOne('/api/analysis-jobs?includeHidden=true').flush([]);
    expect(localStorage.getItem(SHOW_HIDDEN_JOBS_KEY)).toBe('1');

    c.setShowHidden(false);
    http.expectOne('/api/analysis-jobs').flush([]);
    expect(localStorage.getItem(SHOW_HIDDEN_JOBS_KEY)).toBe('0');
  });

  // d16-rk-auftraege-hilfe-symbol-abgesetzt: die lange Beschriftung brach um und schob das ? an den rechten Rand.
  it('390 px: „Versteckte Aufträge einblenden“ einzeilig, das ? direkt dahinter', async () => {
    const { fixture, http } = await make();
    http.expectOne('/api/analysis-jobs').flush([]);
    for (const lang of ['de', 'en', 'hr', 'hu']) {
      await useRealTranslations(lang);
      fixture.detectChanges();
      inFrame(fixture.nativeElement as HTMLElement, 390, root => {
        const label = root.querySelector('.show-hidden mat-checkbox .mdc-label')!;
        const range = label.ownerDocument.createRange();
        range.selectNodeContents(label);
        const text = range.getBoundingClientRect();
        expect(text.height).withContext(`${lang}: eine Zeile`).toBeLessThan(30);
        const gap = root.querySelector('.show-hidden app-help-hint')!.getBoundingClientRect().left - text.right;
        expect(gap).withContext(lang).toBeLessThanOrEqual(12);
      });
    }
  });

  it('eingeblendete Aufträge tragen Art und Bezug, Engine-Wechsel bleibt, Löschen gibt es nicht', async () => {
    localStorage.setItem(SHOW_HIDDEN_JOBS_KEY, '1');
    const { fixture, c, http } = await make();
    http.expectOne('/api/analysis-jobs?includeHidden=true').flush([
      job(1),
      job(2, { hidden: { kind: 'comparison', comparisonId: 77, ply: 23, origin: null, lineKind: 'candidate', move: 'e2e4' } }),
      job(3, { hidden: { kind: 'refine', gameAnalysisId: 9, ply: 4, origin: 'club' } }),
    ]);
    http.expectOne('/api/engine/external').flush(engines);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const cards = el.querySelectorAll('mat-card.job');
    expect(cards.length).toBe(3);

    expect(cards[0].querySelector('.kind')).toBeNull();
    expect(cards[0].querySelectorAll('.job-head button:not(.job-open)').length).withContext('Brett + Löschen').toBe(2);

    expect(cards[1].querySelector('.kind')?.textContent).toContain('analysisJobs.kind.comparison');
    expect(cards[1].querySelector('.job-ref a')?.getAttribute('href')).toBe('/analysis/compare/77');
    expect(cards[1].querySelector('.job-ref')?.textContent).toContain('analysisJobs.ref.move');
    expect(c.moveNo(23)).toBe('12…');
    expect(cards[1].querySelectorAll('.job-head button:not(.job-open)').length).withContext('nur Brett').toBe(1);

    expect(cards[2].querySelector('.kind')?.textContent).toContain('analysisJobs.kind.refine');
    expect(cards[2].querySelector('.job-ref')?.textContent).toContain('analysisJobs.origin.club');
    expect(cards[2].querySelector('.job-ref a')?.getAttribute('href')).toBe('/analysis/games/9');

    // Aufgeklappt: Engine-Wechsel wie bei jedem Auftrag, dazu der Hinweis, warum hier nicht gelöscht wird
    c.toggle(c.jobs[1]);
    fixture.detectChanges();
    expect(el.querySelector('.job-body .hidden-hint')?.textContent).toContain('analysisJobs.hiddenNoDelete');
    expect(el.querySelector('.job-body mat-select')).not.toBeNull();
    c.editEngineId = 'eei_gross';
    c.save(c.jobs[1]);
    const put = http.expectOne('/api/analysis-jobs/2');
    expect(put.request.body.engineId).toBe('eei_gross');
    put.flush(job(2, { engineId: 'eei_gross', status: 'queued' }));
    expect(c.jobs[1].hidden?.kind).withContext('Kennzeichen bleibt nach dem Wechsel').toBe('comparison');

    const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(true));
    c.remove(c.jobs[2]);
    expect(ask).not.toHaveBeenCalled();
    http.verify();
  });

  /** Link „Fehleranalyse läuft“ der Partieseite (1.138.0): `?analysis=` lädt nur die Aufträge dieser Analyse, ohne Haken
   *  und ohne die gemerkte Wahl anzufassen; „Alle Aufträge“ (Adresse ohne Filter) lädt wieder die normale Liste. */
  it('?analysis= zeigt nur die Aufträge der Partie-Analyse und „Alle Aufträge“ hebt den Filter auf', async () => {
    const query = new BehaviorSubject(convertToParamMap({ analysis: '49940' }));
    await TestBed.configureTestingModule({
      imports: [AnalysisJobsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { queryParamMap: query.asObservable(), snapshot: { queryParamMap: query.value } } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(AnalysisJobsComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/analysis-jobs?analysis=49940').flush([
      job(7, { status: 'running', hidden: { kind: 'comparison', comparisonId: 6640, gameAnalysisId: 49940, ply: 21 } })]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(c.analysisFilter).toBe(49940);
    expect(el.querySelector('.show-hidden mat-checkbox')).withContext('kein Haken im Filter').toBeNull();
    expect(el.querySelector('.filter-line')?.textContent).toContain('analysisJobs.filteredToGame');
    expect(el.querySelector('.filter-line a')?.getAttribute('href')).toBe('/analysis/jobs');
    expect(c.jobs.map(j => j.id)).toEqual([7]);
    expect(localStorage.getItem(SHOW_HIDDEN_JOBS_KEY)).toBeNull();

    query.next(convertToParamMap({}));
    http.expectOne('/api/analysis-jobs').flush([]);
    fixture.detectChanges();
    expect(c.analysisFilter).toBeNull();
    expect(el.querySelector('.show-hidden mat-checkbox')).not.toBeNull();
    http.verify();
  });

  it('?analysis= ohne offene Aufträge sagt, dass für die Partie nichts mehr läuft', async () => {
    const query = new BehaviorSubject(convertToParamMap({ analysis: '12' }));
    await TestBed.configureTestingModule({
      imports: [AnalysisJobsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { queryParamMap: query.asObservable(), snapshot: { queryParamMap: query.value } } }],
    }).compileComponents();
    const fixture = TestBed.createComponent(AnalysisJobsComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/analysis-jobs?analysis=12').flush([]);
    http.expectOne('/api/engine/external').flush({ hasCredentials: false, tokenInvalid: false, engines: [] });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.empty-state')?.textContent).toContain('analysisJobs.emptyForGame');
  });
});
