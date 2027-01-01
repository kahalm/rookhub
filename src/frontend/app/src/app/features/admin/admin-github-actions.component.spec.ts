import { TestBed, fakeAsync, tick, discardPeriodicTasks } from '@angular/core/testing';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { applyTranslations, loadTranslations } from '../../testing/real-translations';
import { AdminGithubActionsComponent, CiRun, CiRepo } from './admin-github-actions.component';

function makeRun(partial: Partial<CiRun>): CiRun {
  return {
    id: 1, name: 'CI', title: 't', branch: '', event: 'push',
    status: 'completed', conclusion: 'success', runNumber: 1,
    createdAt: '2026-07-01T00:00:00Z', updatedAt: '2026-07-01T00:01:00Z',
    htmlUrl: 'http://x', actor: null, headSha: null, ref: null, isTag: false,
    ...partial,
  };
}

/** rookhub-Repo: Markierung kommt aus dem client-seitigen buildSha/buildRef. */
const rookhub: CiRepo = { repo: 'rookhub', error: null, runs: [] };
/** Fremd-Stack: Markierung kommt aus repo.runningSha/runningRef (vom Server). */
function stack(runningSha?: string | null, runningRef?: string | null): CiRepo {
  return { repo: 'chessresults_crawler', error: null, runs: [], runningSha, runningRef };
}

describe('AdminGithubActionsComponent.isRunningBuild', () => {
  let comp: AdminGithubActionsComponent;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [AdminGithubActionsComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting()],
    });
    comp = TestBed.createComponent(AdminGithubActionsComponent).componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  function initWith(body: { sha?: string; ref?: string } | null) {
    comp.ngOnInit();
    httpMock.expectOne('/build-info.json').flush(body);
    // Der Runs-Poll (timer(0,5000)) feuert asynchron; falls er im Test doch schon lief, abfangen.
    httpMock.match('/api/admin/ci/runs').forEach(r => r.flush({ configured: true, repos: [], fetchedAt: '' }));
  }

  it('markiert nur den passenden Ref-Run, wenn der Build seinen Ref meldet (:dev = master)', () => {
    initWith({ sha: 'abc1234def', ref: 'master' });
    expect(comp.isRunningBuild(makeRun({ headSha: 'abc1234def', ref: 'master' }), rookhub)).toBe(true);
    // Gleiche SHA, aber Tag-Run → NICHT markiert (das ist der :prod-Run).
    expect(comp.isRunningBuild(makeRun({ headSha: 'abc1234def', ref: 'v0.234.0', isTag: true }), rookhub)).toBe(false);
  });

  it('markiert bei :prod nur den Tag-Run', () => {
    initWith({ sha: 'abc1234def', ref: 'v0.234.0' });
    expect(comp.isRunningBuild(makeRun({ headSha: 'abc1234def', ref: 'v0.234.0', isTag: true }), rookhub)).toBe(true);
    expect(comp.isRunningBuild(makeRun({ headSha: 'abc1234def', ref: 'master' }), rookhub)).toBe(false);
  });

  it('fällt ohne gemeldeten Ref (altes Image) auf reines SHA-Matching zurück', () => {
    initWith({ sha: 'abc1234def' });
    expect(comp.buildRef).toBeNull();
    expect(comp.isRunningBuild(makeRun({ headSha: 'abc1234def', ref: 'master' }), rookhub)).toBe(true);
    expect(comp.isRunningBuild(makeRun({ headSha: 'abc1234def', ref: 'v0.234.0' }), rookhub)).toBe(true);
  });

  it('markiert nichts ohne build-info oder ohne SHA-Übereinstimmung', () => {
    initWith(null);
    expect(comp.buildSha).toBeNull();
    expect(comp.isRunningBuild(makeRun({ headSha: 'abc1234def', ref: 'master' }), rookhub)).toBe(false);
  });

  it('markiert Fremd-Stacks aus repo.runningSha/runningRef (nicht dem rookhub-Build)', () => {
    initWith({ sha: 'rookhubsha', ref: 'master' });   // rookhub-eigener Build; für Fremd-Stack irrelevant
    // Crawler läuft auf einem eigenen Commit/Ref → markiert bei Übereinstimmung.
    expect(comp.isRunningBuild(makeRun({ headSha: 'crawlersha', ref: 'master' }), stack('crawlersha', 'master'))).toBe(true);
    // Gleiche SHA, anderer Ref (Tag-Run) → nicht markiert.
    expect(comp.isRunningBuild(makeRun({ headSha: 'crawlersha', ref: 'v1.2.3', isTag: true }), stack('crawlersha', 'master'))).toBe(false);
    // Kein runningSha (Stack nicht erreichbar/altes Image) → nichts markiert.
    expect(comp.isRunningBuild(makeRun({ headSha: 'crawlersha', ref: 'master' }), stack(null, null))).toBe(false);
  });

  it('d13: zweite Zeile beginnt mit Zweig, Startzeit, Dauer; voller Text im Tooltip, Workflow nicht doppelt', () => {
    TestBed.inject(TranslateService).setTranslation('en', { common: { durationSec: '{{s}} s', durationMinSec: '{{m}} min {{s}} s' } });
    const f = TestBed.createComponent(AdminGithubActionsComponent);
    const started = '2026-07-01T10:00:00Z';
    const run = (over: Partial<CiRun>) => makeRun({ name: 'Build', ref: 'master', runNumber: 77, actor: 'kahalm',
      createdAt: started, updatedAt: '2026-07-01T10:01:05Z', ...over });
    f.componentInstance.overview = { configured: true, fetchedAt: '', repos: [
      { repo: 'x', error: null, runs: [run({ id: 1, title: 'fix: etwas' }), run({ id: 2, title: '' })] }] };
    f.componentInstance.loading = false;
    f.detectChanges();
    httpMock.match(() => true);
    const metas = Array.from((f.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.run-meta'));
    const flat = metas.map(m => m.textContent!.replace(/\s+/g, ' '));
    expect(flat[0].indexOf('master')).toBeLessThan(flat[0].indexOf('1 min 5 s'));
    expect(flat[0].indexOf('1 min 5 s')).toBeLessThan(flat[0].indexOf('#77'));
    expect(flat[0].indexOf('#77')).toBeLessThan(flat[0].indexOf('Build'));
    expect(flat[0]).not.toContain('admin.ci.started');
    expect(flat[1]).not.toContain('Build');           // dort ist der Workflow schon der Titel
    expect(metas[0].title).toContain('admin.ci.started');
    expect(metas[0].title).toContain('kahalm');
    expect((f.nativeElement as HTMLElement).querySelector<HTMLElement>('.run-title')!.title).toBe('fix: etwas');
    f.destroy();
  });

  it('d14: Dauer mit Zahl und Einheit nach DESIGN 5.13, Reiter mit 16 px Innenabstand oben, seitlich bündig', () => {
    TestBed.inject(TranslateService).setTranslation('en', { common: { durationSec: '{{s}} s', durationMinSec: '{{m}} min {{s}} s' } });
    TestBed.inject(TranslateService).use('en');
    expect(comp.fmtDur(57)).toBe('57 s');
    expect(comp.fmtDur(65)).toBe('1 min 5 s');
    expect(comp.fmtDur(3900).replace(/\s/g, ' ')).toBe('1 h 5 min');
    const f = TestBed.createComponent(AdminGithubActionsComponent);
    f.detectChanges();
    httpMock.match(() => true);
    const cs = getComputedStyle((f.nativeElement as HTMLElement).querySelector('.ci')!);
    expect(cs.paddingTop).toBe('16px');
    expect(cs.paddingLeft).toBe('0px');
    f.destroy();
  });

  /**
   * Codereview I1-017: für rookhub laufen API und Frontend aus VERSCHIEDENEN Läufen, sobald ein Push nur eine Seite
   * berührt. Markiert war allein der Frontend-Lauf — ein neues (oder ausgebliebenes) API-Image war unsichtbar.
   */
  describe('liveTags (rookhub: API und Frontend getrennt)', () => {
    const apiRun = makeRun({ id: 2, headSha: 'aaa1111', ref: 'master' });
    const frontRun = makeRun({ id: 3, headSha: 'fff2222', ref: 'master' });
    const split: CiRepo = { repo: 'rookhub', error: null, runs: [apiRun, frontRun],
      runningSha: 'fff2222', runningRef: 'master', apiSha: 'aaa1111', apiRef: 'master' };

    it('markiert den API-Lauf als API und den Frontend-Lauf als Frontend', () => {
      initWith({ sha: 'fff2222', ref: 'master' });
      expect(comp.liveTags(apiRun, split)).toEqual(['api']);
      expect(comp.liveTags(frontRun, split)).toEqual(['frontend']);
      expect(comp.liveTags(makeRun({ headSha: 'ccc3333', ref: 'master' }), split)).toEqual([]);
    });

    it('ein Lauf, der beides gebaut hat, trägt EIN Abzeichen „beides"', () => {
      initWith({ sha: 'aaa1111', ref: 'master' });
      const same: CiRepo = { ...split, runningSha: 'aaa1111' };
      expect(comp.liveTags(apiRun, same)).toEqual(['both']);
    });

    it('der API-Ref zählt wie beim Frontend: gleicher Commit, anderer Ref → nicht markiert', () => {
      initWith({ sha: 'fff2222', ref: 'master' });
      expect(comp.liveTags(makeRun({ headSha: 'aaa1111', ref: 'v0.600.0', isTag: true }), split)).toEqual([]);
    });

    it('ohne API-Angabe (altes Image) bleibt es beim bisherigen einen Abzeichen', () => {
      initWith({ sha: 'fff2222', ref: 'master' });
      const old: CiRepo = { ...split, apiSha: null, apiRef: null };
      expect(comp.liveTags(frontRun, old)).toEqual(['live']);
      expect(comp.liveTags(apiRun, old)).toEqual([]);
      // Fremd-Stacks kennen keine API-Angabe.
      expect(comp.liveTags(makeRun({ headSha: 'crawlersha', ref: 'master' }), stack('crawlersha', 'master'))).toEqual(['live']);
    });

    it('nennt den API-Commit für die Kopfzeile', () => {
      initWith(null);
      expect(comp.apiSha).toBeNull();
      comp.overview = { configured: true, repos: [split], fetchedAt: '' };
      expect(comp.apiSha).toBe('aaa1111');
    });
  });
});

/**
 * Die Restzeit-Schätzung. Gemeldet am 2026-09-20: sie fiel zu kurz aus — in derselben Liste stehen
 * der kurze Test-Lauf und der lange Image-Bau, und ein Mittel über beide schätzt für den Bau zu
 * knapp.
 */
describe('AdminGithubActionsComponent ETA', () => {
  let comp: AdminGithubActionsComponent;
  let httpMock: HttpTestingController;
  const t0 = Date.parse('2026-09-20T10:00:00Z');

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [AdminGithubActionsComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting()],
    });
    comp = TestBed.createComponent(AdminGithubActionsComponent).componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  function done(name: string, seconds: number, over: Partial<CiRun> = {}): CiRun {
    return makeRun({
      name, status: 'completed', conclusion: 'success',
      createdAt: new Date(t0).toISOString(),
      updatedAt: new Date(t0 + seconds * 1000).toISOString(),
      ...over,
    });
  }

  /** Läuft seit `elapsed` Sekunden. */
  function running(name: string, elapsed: number): CiRun {
    return makeRun({ name, status: 'in_progress', conclusion: null,
      createdAt: new Date(t0 - elapsed * 1000).toISOString() });
  }

  function compute(repo: CiRepo): void {
    comp.overview = { configured: true, repos: [repo], fetchedAt: '' };
    (comp as unknown as { nowMs: number }).nowMs = t0;
    (comp as unknown as { recomputeEta(): void }).recomputeEta();
  }

  it('rechnet mit dem WORKFLOW des laufenden Laufs, nicht über alle Läufe gemittelt', () => {
    const repo: CiRepo = { repo: 'rookhub', error: null, runs: [
      running('Build & Push Docker Images', 60),
      done('Build & Push Docker Images', 600),
      done('tests', 120),
      done('tests', 100),
    ] };

    compute(repo);

    // Das alte Mittel über alle vier (~273 s) hätte 213 s Restzeit gemeldet; richtig sind ~540 s.
    expect(comp.running[0].remaining).toBe(540);
    expect(comp.running[0].overdue).toBeFalse();
  });

  it('nimmt die Zahl des Servers zum Workflow, wenn sie mitkommt', () => {
    const repo: CiRepo = {
      repo: 'rookhub', error: null,
      typicalSeconds: { 'Build & Push Docker Images': 900 },
      runs: [running('Build & Push Docker Images', 300), done('Build & Push Docker Images', 400)],
    };

    compute(repo);

    expect(comp.running[0].remaining).toBe(600);
  });

  it('lässt gescheiterte Läufe aus der Schätzung heraus', () => {
    // Ein abgebrochener Lauf endet oft nach Sekunden und zöge die Schätzung nach unten.
    const repo: CiRepo = { repo: 'rookhub', error: null, runs: [
      running('tests', 30),
      done('tests', 5, { conclusion: 'cancelled' }),
      done('tests', 240),
    ] };

    compute(repo);

    expect(comp.running[0].remaining).toBe(210);
  });

  it('sagt „dauert länger als üblich", statt ewig „gleich fertig" zu zeigen', () => {
    const repo: CiRepo = { repo: 'rookhub', error: null, runs: [
      running('tests', 400),
      done('tests', 200),
    ] };

    compute(repo);

    expect(comp.running[0].overdue).toBeTrue();
  });

  it('ohne vergleichbaren Lauf gibt es keine Schätzung', () => {
    const repo: CiRepo = { repo: 'rookhub', error: null, runs: [running('tests', 30), done('andere', 300)] };

    compute(repo);

    expect(comp.running[0].remaining).toBeNull();
  });
});

/** Die Admin-Seite ist OnPush — wie hier der Host. Ohne markForCheck in der CI-Komponente blieb die Übersicht
 *  nach der HTTP-Antwort leer, bis irgendein Klick die Seite neu zeichnete (07.11.2026). */
@Component({
  selector: 'app-onpush-host',
  standalone: true,
  imports: [AdminGithubActionsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<app-admin-github-actions />',
})
class OnPushHostComponent {}

describe('AdminGithubActionsComponent unter einem OnPush-Elternteil', () => {
  it('zeigt die Übersicht direkt nach der Antwort, ohne Klick', fakeAsync(() => {
    TestBed.configureTestingModule({
      imports: [OnPushHostComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(OnPushHostComponent);
    const httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    tick(0);
    httpMock.match('/build-info.json').forEach(r => r.flush(null));
    httpMock.expectOne('/api/admin/ci/runs').flush({
      configured: true, fetchedAt: '',
      repos: [{ repo: 'mein-testrepo-xyz', error: null, runs: [] }],
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('mein-testrepo-xyz');
    discardPeriodicTasks();
  }));
});

/** Design-Check d12 (d12-rk-ci-live-abzeichen-abgeschnitten): bei langem Titel bleibt das „live“-Abzeichen sichtbar. */
describe('AdminGithubActionsComponent live-Abzeichen', () => {
  it('steht neben, nicht in dem gekürzten Titel', fakeAsync(() => {
    TestBed.configureTestingModule({
      imports: [OnPushHostComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(OnPushHostComponent);
    (fixture.nativeElement as HTMLElement).style.display = 'block';
    (fixture.nativeElement as HTMLElement).style.width = '500px';
    const httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    tick(0);
    httpMock.match('/build-info.json').forEach(r => r.flush(null));
    const long = 'feat(irgendwas): ein sehr langer Commit-Titel, der die Spalte sicher sprengt und gekürzt werden muss (1.000.0)';
    httpMock.expectOne('/api/admin/ci/runs').flush({
      configured: true, fetchedAt: '',
      repos: [{ repo: 'chessresults_crawler', error: null, runningSha: 'abc', runs: [makeRun({ title: long, headSha: 'abc' })] }],
    });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const tag = el.querySelector('.run-live-tag') as HTMLElement;
    expect(tag).not.toBeNull();
    expect(tag.closest('.run-title')).toBeNull();
    const head = el.querySelector('.run-head') as HTMLElement;
    expect(tag.getBoundingClientRect().right).toBeLessThanOrEqual(head.getBoundingClientRect().right + 1);
    discardPeriodicTasks();
  }));
});

/** Design-Check d15: kurze Kopfzeile mit Hilfe hinter dem ?, gelbe Zeilen fluchten mit den übrigen. */
describe('AdminGithubActionsComponent Kopf und Zeilen (d15)', () => {
  for (const lang of ['de', 'en', 'hr', 'hu']) {
    it(`Kopf am Handy höchstens drei Zeilen, Beobachten-Hinweis hinter dem ? ohne Emoji; Statussymbole fluchten (${lang})`, async () => {
      const json = await loadTranslations(lang);
      const ci = (json as any).admin.ci;
      expect(ci.subtitle + ci.subtitleHelp).not.toContain('👁');
      fakeAsync(() => {
        TestBed.configureTestingModule({
          imports: [OnPushHostComponent],
          providers: [provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting()],
        });
        applyTranslations(lang, json);
        const fixture = TestBed.createComponent(OnPushHostComponent);
        const el = fixture.nativeElement as HTMLElement;
        el.style.cssText = 'display: block; width: 358px; font-family: Roboto, sans-serif';
        const httpMock = TestBed.inject(HttpTestingController);
        fixture.detectChanges();
        tick(0);
        httpMock.match('/build-info.json').forEach(r => r.flush({ sha: 'abcdef1234', ref: 'master' }));
        httpMock.expectOne('/api/admin/ci/runs').flush({
          configured: true, fetchedAt: '',
          repos: [{ repo: 'rookhub', error: null, runningSha: 'abc', apiSha: 'abc',
            runs: [makeRun({ headSha: 'abc' }), makeRun({ id: 2, headSha: 'def' })] }],
        });
        fixture.detectChanges();
        const sub = el.querySelector<HTMLElement>('.ci-sub')!;
        expect(sub.querySelector('app-help-hint')).not.toBeNull();
        expect(sub.textContent).toContain(ci.subtitle);
        expect(sub.textContent).toContain(ci.subtitleLive);
        // d16-rk-admin-ci-trennpunkt-zeilenanfang: Trennpunkte nur über .rh-dots, jede Angabe bricht als Ganzes um
        expect(sub.classList).toContain('rh-dots');
        expect(sub.children.length).toBe(5);
        expect(sub.textContent).not.toContain('·');
        expect(sub.children[4].textContent).toBe(`${ci.runningApi} abc`);
        expect(sub.scrollWidth).toBeLessThanOrEqual(sub.clientWidth);
        expect(sub.textContent).not.toContain(ci.subtitleHelp);
        const range = document.createRange();
        range.selectNodeContents(sub);
        expect(range.getBoundingClientRect().height).toBeLessThanOrEqual(3 * 24);
        expect(el.querySelectorAll('.run-deployed').length).toBe(1);
        const [live, plain] = [...el.querySelectorAll('.run-badge')].map(b => b.getBoundingClientRect().left);
        expect(Math.abs(live - plain)).toBeLessThanOrEqual(0.5);
        discardPeriodicTasks();
      })();
    });
  }
});
