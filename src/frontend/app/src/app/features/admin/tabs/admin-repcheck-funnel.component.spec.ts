import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, TestRequest } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { renderAfterHttpInterceptor } from '../../../core/render-after-http.interceptor';
import {
  AdminRepcheckFunnelComponent, FUNNEL_STAGES, REPCHECK_FUNNEL_URL, RepcheckFunnel, isoDay, stageShare,
} from './admin-repcheck-funnel.component';

/** Host OnPush wie die Admin-Seite (Angular-22-Falle, Muster admin-tabs-onpush.spec.ts). */
@Component({ selector: 'app-h-funnel', standalone: true, imports: [AdminRepcheckFunnelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush, template: '<app-admin-repcheck-funnel />' })
class FunnelHost {}

function sample(): RepcheckFunnel {
  const counts: Record<string, number> = { connected: 8, marked: 6, analyzeAttempt: 5, analyze: 4, courseImport: 2,
    savedGame: 3, training: 1, active1: 4, active7: 2, active30: 1, uninstalled: 2 };
  const user = (id: number, connectedAt: string, extra: object = {}) => ({
    userId: id, username: 'u' + id, guest: false, mergedIntoUserId: null, browser: 'chrome', connectedAt,
    markedAt: null, analyzeAttemptAt: null, analyzeAt: null, courseImportAt: null, savedGameAt: null, trainingAt: null,
    activeDays: 1, lastActiveDay: null, active1: false, active7: false, active30: false, uninstalledAt: null, ...extra,
  });
  return {
    from: '2026-09-21', to: '2026-12-20', total: 8,
    stages: FUNNEL_STAGES.map(key => ({ key, count: counts[key] })),
    users: [
      user(1, '2026-10-01T10:00:00Z', { markedAt: '2026-10-01T11:00:00Z', active1: true }),
      user(2, '2026-12-01T10:00:00Z', { guest: true, username: null, browser: 'firefox' }),
      user(3, '2026-11-01T10:00:00Z', { mergedIntoUserId: 1, uninstalledAt: '2026-11-03T10:00:00Z' }),
    ],
    reasons: [{ reason: 'no_repertoire', count: 2 }, { reason: null, count: 3 }],
    feedback: [{ createdAt: '2026-11-03T10:00:00Z', reason: 'no_repertoire', text: 'Wusste nicht, womit', version: '1.80.0',
      browser: 'chrome', lang: 'de', linked: true }],
  };
}

describe('AdminRepcheckFunnelComponent (Admin „RepCheck-Trichter")', () => {
  let http: HttpTestingController;

  async function open(): Promise<ComponentFixture<FunnelHost>> {
    await TestBed.configureTestingModule({
      imports: [FunnelHost],
      providers: [
        provideHttpClient(withInterceptors([renderAfterHttpInterceptor])), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    const f = TestBed.createComponent(FunnelHost);
    f.autoDetectChanges();
    await f.whenStable();
    return f;
  }
  const pending = (): TestRequest => http.expectOne(r => r.url === REPCHECK_FUNNEL_URL);
  const comp = (f: ComponentFixture<FunnelHost>) =>
    f.debugElement.children[0].componentInstance as AdminRepcheckFunnelComponent;
  const el = (f: ComponentFixture<FunnelHost>) => f.nativeElement as HTMLElement;

  beforeEach(() => { http = undefined as unknown as HttpTestingController; });
  afterEach(() => http?.verify());

  it('Prozent bezieht sich auf total (Stufe „verbunden"), leere Kohorte = 0', () => {
    expect(stageShare(8, 8)).toBe(100);
    expect(stageShare(2, 8)).toBe(25);
    expect(stageShare(3, 0)).toBe(0);
    expect(stageShare(9, 8)).toBe(100);
  });

  it('lädt mit den Standardfiltern (letzte 90 Tage, alle) und zeichnet nach der Antwort (OnPush-Host)', async () => {
    const f = await open();
    const req = pending();
    const p = req.request.params;
    expect(p.get('to')).toBe(isoDay(new Date()));
    expect(p.get('from')).toBe(isoDay(new Date(Date.now() - 90 * 86_400_000)));
    expect(p.get('kind')).toBe('all');
    expect(p.get('browser')).toBe('all');
    expect(el(f).querySelector('app-loading-spinner')).not.toBeNull();
    req.flush(sample());
    await f.whenStable();
    expect(el(f).querySelector('app-loading-spinner')).toBeNull();
    const stages = el(f).querySelectorAll('[data-testid="funnel"] li');
    expect(stages.length).toBe(FUNNEL_STAGES.length);
    expect([...stages].map(s => s.getAttribute('data-stage'))).toEqual([...FUNNEL_STAGES]);
    const pct = [...el(f).querySelectorAll('[data-testid="stage-pct"]')].map(e => e.textContent!.trim());
    expect(pct[0]).toBe('100%');
    expect(pct[FUNNEL_STAGES.indexOf('marked')]).toBe('75%');
    expect(pct[FUNNEL_STAGES.indexOf('courseImport')]).toBe('25%');
    const bar = el(f).querySelector('[data-stage="analyze"] .bar') as HTMLElement;
    expect(bar.style.width).toBe('50%');
    // Durchklicken 31.12.2026: auch 0 hatte einen kleinen Balken.
    for (const li of [...stages]) expect((li.querySelector('.bar') as HTMLElement).offsetWidth > 0).withContext(li.getAttribute('data-stage')!).toBe(li.querySelector('.stage-count')!.textContent!.trim() !== '0');
  });

  it('Filter gehen als Query-Parameter an den Server', async () => {
    const f = await open();
    pending().flush(sample());
    await f.whenStable();
    const c = comp(f);
    c.setKind('guest');
    let req = pending();
    expect(req.request.params.get('kind')).toBe('guest');
    req.flush(sample());
    c.setBrowser('firefox');
    req = pending();
    expect(req.request.params.get('browser')).toBe('firefox');
    expect(req.request.params.get('kind')).toBe('guest');
    req.flush(sample());
    c.setFrom('2026-01-01');
    c.setTo('2026-02-01');
    // LatestRequest: die erste der beiden Anfragen ist abgebrochen, nur die zweite zählt
    const reqs = http.match(r => r.url === REPCHECK_FUNNEL_URL);
    expect(reqs.length).toBe(2);
    expect(reqs[0].cancelled).toBeTrue();
    expect(reqs[1].request.params.get('from')).toBe('2026-01-01');
    expect(reqs[1].request.params.get('to')).toBe('2026-02-01');
    reqs[1].flush(sample());
    // leeres Datumsfeld entfällt (Server nimmt seine Vorgabe)
    c.setFrom('');
    req = pending();
    expect(req.request.params.has('from')).toBeFalse();
    req.flush(sample());
    await f.whenStable();
  });

  it('Filterkasten ist zu; „Filter ▾“ öffnet ihn, Zahl und Chips zeigen abweichende Werte (d15)', async () => {
    const f = await open();
    pending().flush(sample());
    await f.whenStable();
    const toggle = el(f).querySelector<HTMLButtonElement>('.filters-toggle')!;
    const chips = () => [...el(f).querySelectorAll<HTMLButtonElement>('.filter-chip')];
    expect(el(f).querySelector('.filters')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).not.toContain('(');
    expect(chips()).toEqual([]);
    toggle.click();
    await f.whenStable();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-controls')).toBe(el(f).querySelector('.filters')!.id);
    expect(el(f).querySelectorAll('.filters app-iso-date-field').length).toBe(2);

    comp(f).setKind('guest');
    comp(f).setFrom('2026-01-01');
    comp(f).setTo('2026-02-01');
    http.match(r => r.url === REPCHECK_FUNNEL_URL).at(-1)!.flush(sample());
    toggle.click();
    await f.whenStable();
    expect(toggle.textContent).toContain('(2)');                        // von/bis ist EIN Filter
    expect(chips().map(c => c.dataset['chip'])).toEqual(['period', 'kind']);
    expect(chips()[0].textContent).toContain('Feb 1, 2026');
    chips()[0].click();
    const req = pending();
    expect(req.request.params.get('to')).toBe(isoDay(new Date()));
    expect(req.request.params.get('kind')).toBe('guest');
    req.flush(sample());
    await f.whenStable();
    expect(chips().map(c => c.dataset['chip'])).toEqual(['kind']);
    comp(f).setFrom('');                                                 // leer = Vorgabe des Servers, kein Filter
    pending().flush(sample());
    expect(comp(f).filterChips().map(c => c.key)).toEqual(['kind']);
  });

  it('Tabelle: Gäste gekennzeichnet, nach Verbindungsdatum sortierbar, erreichte Stufen mit Häkchen', async () => {
    const f = await open();
    pending().flush(sample());
    await f.whenStable();
    const names = () => [...el(f).querySelectorAll('[data-testid="user-row"] .uname')].map(e => e.textContent!.trim());
    expect(names()).toEqual(['#2', 'u3', 'u1']);   // neueste zuerst
    (el(f).querySelector('[data-testid="sort-connected"]') as HTMLButtonElement).click();
    await f.whenStable();
    expect(names()).toEqual(['u1', 'u3', '#2']);
    expect(el(f).querySelectorAll('[data-testid="guest-chip"]').length).toBe(1);
    const firstRow = el(f).querySelectorAll('[data-testid="user-row"]')[0];
    expect(firstRow.querySelectorAll('mat-icon.yes').length).toBe(2);   // markiert + aktiv nach 1 Tag
  });

  it('Gründe: Zähler je Grund, ohne Angabe gesondert, Freitexte mit Zuordnung', async () => {
    const f = await open();
    pending().flush(sample());
    await f.whenStable();
    const items = el(f).querySelectorAll('[data-testid="reasons"] li');
    expect(items.length).toBe(2);
    expect(items[1].getAttribute('data-reason')).toBe('none');
    expect(items[1].textContent).toContain('admin.repcheck.noReason');
    expect(items[0].textContent).toContain('repcheckBye.reasons.no_repertoire');
    const fb = el(f).querySelector('[data-testid="feedback"]')!.textContent!;
    expect(fb).toContain('Wusste nicht, womit');
    expect(fb).toContain('v1.80.0');
    expect(fb).toContain('admin.repcheck.linkedYes');
  });

  it('Ladefehler zeigt app-load-error, Wiederholen lädt neu', async () => {
    const f = await open();
    pending().flush({}, { status: 500, statusText: 'err' });
    await f.whenStable();
    expect(el(f).querySelector('app-load-error')).not.toBeNull();
    comp(f).load();
    pending().flush(sample());
    await f.whenStable();
    expect(el(f).querySelector('app-load-error')).toBeNull();
    expect(el(f).querySelector('[data-testid="funnel"]')).not.toBeNull();
  });

  it('breite Tabelle scrollt in ihrem Kasten, nicht die Seite (390 px)', async () => {
    const f = await open();
    // echte Beschriftungen (Schlüssel wären breiter als jeder Text)
    const res = await fetch('/i18n/en.json').then(r => r.ok ? r : fetch('/base/i18n/en.json'));
    const tr = TestBed.inject(TranslateService);
    tr.setTranslation('en', await res.json());
    tr.use('en');
    el(f).style.display = 'block';
    el(f).style.width = '390px';
    pending().flush(sample());
    await f.whenStable();
    el(f).querySelector<HTMLButtonElement>('.filters-toggle')!.click();
    await f.whenStable();
    const wrap = el(f).querySelector('.table-scroll') as HTMLElement;
    expect(wrap.scrollWidth).toBeGreaterThan(wrap.clientWidth);
    const wide = [...el(f).querySelectorAll<HTMLElement>('*')].filter(e => !wrap.contains(e) && e.getBoundingClientRect().right > el(f).getBoundingClientRect().right + 1).map(e => e.tagName + '.' + e.className);
    expect(wide).toEqual([]);
    expect(el(f).scrollWidth).toBeLessThanOrEqual(el(f).clientWidth);
  });
});
