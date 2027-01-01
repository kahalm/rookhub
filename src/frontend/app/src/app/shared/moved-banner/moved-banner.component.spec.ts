import { Component, Type, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../core/auth.service';
import { HandoffService } from '../../core/handoff.service';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { PwaInstallService } from '../../core/pwa-install.service';
import { useRealTranslations } from '../../testing/real-translations';
import { of } from 'rxjs';
import { provideTranslateService } from '@ngx-translate/core';
import { Router, provideRouter } from '@angular/router';
import { LEGAL_SITE, LegalSiteKind, defaultLegalSite } from '../../core/legal-site';
import { ORG_SISTERS_LIVE } from '../../core/partner-site';
import { MovedBannerComponent } from './moved-banner.component';
import { MOVED_BANNER_KEY, MOVED_BANNER_PAUSE_MS, MovedNotice, SISTERS_LIVE, SITE_LOCATION } from './moved-notice';
import { MovedStripComponent } from './moved-strip.component';

describe('MovedBannerComponent (Umzug auf rookhub.org)', () => {
  const OLD = 'https://rookhub.oberschmid.homes';
  let calls: string[];

  afterEach(() => localStorage.removeItem(MOVED_BANNER_KEY));

  function render(origin: string, o: { search?: string; installed?: boolean; loggedIn?: boolean; pending?: number } = {}) {
    calls = [];
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [MovedBannerComponent],
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: SITE_LOCATION, useValue: { origin, search: o.search ?? '' } },
        { provide: AuthService, useValue: { currentUser$: of(o.loggedIn ? {} : null) } },
        { provide: PwaInstallService, useValue: { isInstalled: signal(!!o.installed) } },
        { provide: OfflineQueueService, useValue: { pendingCount: () => o.pending ?? 0, flushAndWait: async () => { calls.push('flush'); } } },
        { provide: HandoffService, useValue: { jumpToNewAddress: async () => { calls.push('jump'); } } },
      ],
    });
    const f = TestBed.createComponent(MovedBannerComponent);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }
  const shown = (el: HTMLElement) => !!el.querySelector('.mb');

  it('steht nur auf der alten Adresse; Dev und lokal nur mit ?moved=1, rookhub.org nie', () => {
    expect(shown(render(OLD).el)).toBeTrue();
    expect(shown(render('https://rookhub.org', { search: '?moved=1' }).el)).toBeFalse();
    expect(shown(render('https://rookhub-dev.oberschmid.homes').el)).toBeFalse();
    expect(shown(render('http://10.24.13.6:8087', { search: '?moved=1' }).el)).toBeTrue();
  });

  it('bleibt in der installierten App aus', () => {
    expect(shown(render(OLD, { installed: true }).el)).toBeFalse();
  });

  it('weggeklickt: 14 Tage Ruhe, danach wieder da', () => {
    const { f, el } = render(OLD);
    el.querySelector<HTMLButtonElement>('.mb-close')!.click();
    f.detectChanges();
    expect(shown(el)).toBeFalse();
    expect(shown(render(OLD).el)).toBeFalse();
    localStorage.setItem(MOVED_BANNER_KEY, String(Date.now() - MOVED_BANNER_PAUSE_MS - 1000));
    expect(shown(render(OLD).el)).toBeTrue();
  });

  it('schickt Vorgemerktes ab, bevor es hinübergeht', async () => {
    const a = render(OLD, { pending: 2 });
    a.el.querySelector<HTMLButtonElement>('.mb-go')!.click();
    await a.f.whenStable();
    expect(calls).toEqual(['flush', 'jump']);
    const b = render(OLD);
    b.el.querySelector<HTMLButtonElement>('.mb-go')!.click();
    await b.f.whenStable();
    expect(calls).toEqual(['jump']);
  });

  it('am Handy (360 px) läuft nichts über; Angemeldete lesen, dass sie angemeldet bleiben', async () => {
    const { f, el } = render(OLD, { loggedIn: true });
    await useRealTranslations('de');
    f.detectChanges();
    el.style.width = '360px';
    document.body.appendChild(el);
    const mb = el.querySelector<HTMLElement>('.mb')!;
    expect(mb.textContent).toContain('Du bleibst angemeldet');
    expect(mb.scrollWidth).toBeLessThanOrEqual(mb.clientWidth);
    el.remove();
  });
});

@Component({ standalone: true, template: '' })
class StubPageComponent {}

describe('Umzugshinweis der Schwesterseiten', () => {
  type Sister = Exclude<LegalSiteKind, 'rookhub'>;
  const SISTERS: Record<Sister, { old: string; address: string; banner: Type<MovedNotice> }> = {
    turnier: { old: 'https://tournament.oberschmid.homes', address: 'tournament.rookhub.org', banner: MovedBannerComponent },
    leaguehub: { old: 'https://leaguehub.oberschmid.homes', address: 'league.rookhub.org', banner: MovedStripComponent },
    kidhub: { old: 'https://kidhub.oberschmid.homes', address: 'kid.rookhub.org', banner: MovedStripComponent },
    clubhub: { old: 'https://clubhub.oberschmid.homes', address: 'club.rookhub.org', banner: MovedStripComponent },
  };
  const KINDS = Object.keys(SISTERS) as Sister[];
  let jumps: unknown[][];

  afterEach(() => localStorage.removeItem(MOVED_BANNER_KEY));

  function render(kind: Sister, o: { origin?: string; search?: string; live?: boolean; user?: object | null; hiddenOn?: RegExp } = {}) {
    jumps = [];
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [SISTERS[kind].banner],
      providers: [
        provideTranslateService({ fallbackLang: 'en' }), provideRouter([{ path: '**', component: StubPageComponent }]),
        { provide: SITE_LOCATION, useValue: { origin: o.origin ?? SISTERS[kind].old, search: o.search ?? '' } },
        ...(o.live === undefined ? [] : [{ provide: SISTERS_LIVE, useValue: o.live }]),
        { provide: LEGAL_SITE, useValue: { ...defaultLegalSite(), kind } },
        { provide: AuthService, useValue: { currentUser$: of(o.user ?? null) } },
        { provide: OfflineQueueService, useValue: { pendingCount: () => 0 } },
        { provide: HandoffService, useValue: { jumpToNewAddress: async (...a: unknown[]) => { jumps.push(a); } } },
      ],
    });
    const f = TestBed.createComponent(SISTERS[kind].banner);
    if (o.hiddenOn) f.componentRef.setInput('hiddenOn', o.hiddenOn);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  }
  const shown = (el: HTMLElement) => !!el.querySelector('[role=region]');

  for (const kind of KINDS) {
    it(`${kind}: auf der alten Adresse nur mit Schalter, auf der neuen nie, auf Dev nur mit ?moved=1`, () => {
      const { address } = SISTERS[kind];
      expect(shown(render(kind, { live: true }).el)).toBeTrue();
      expect(shown(render(kind, { live: false }).el)).toBeFalse();
      expect(shown(render(kind, { live: false, search: '?moved=1' }).el)).withContext('Prod: keine Vorschau').toBeFalse();
      expect(shown(render(kind).el)).withContext('Vorgabe = Schalter').toBe(ORG_SISTERS_LIVE);
      expect(shown(render(kind, { live: true, origin: 'https://' + address, search: '?moved=1' }).el)).toBeFalse();
      expect(shown(render(kind, { live: true, origin: 'http://localhost:4200' }).el)).toBeFalse();
      expect(shown(render(kind, { live: false, origin: 'http://localhost:4200', search: '?moved=1' }).el)).toBeTrue();
    });

    it(`${kind}: nennt die eigene neue Adresse in allen gepflegten Sprachen und passt in 360 px`, async () => {
      const { f, el } = render(kind, { live: true, user: {} });
      document.body.appendChild(el);
      el.style.width = '360px';
      try {
        for (const lang of ['en', 'de', 'hr', 'hu']) {
          await useRealTranslations(lang);
          f.detectChanges();
          const box = el.querySelector<HTMLElement>('[role=region]')!;
          expect(box.textContent).withContext(lang).toContain(SISTERS[kind].address);
          expect(box.textContent).withContext(lang).not.toMatch(/\{\{|(?:app|kids)\.moved|Offline/);
          expect(box.scrollWidth).withContext(lang).toBeLessThanOrEqual(box.clientWidth);
        }
      } finally { el.remove(); }
    });
  }

  it('alte Schreibweise turnier.oberschmid.homes zählt mit', () => {
    expect(shown(render('turnier', { live: true, origin: 'https://turnier.oberschmid.homes' }).el)).toBeTrue();
  });

  it('nicht während „Als Nutzer ansehen“', () => {
    expect(shown(render('leaguehub', { live: true, user: { impersonating: true } }).el)).toBeFalse();
  });

  it('weggeklickt bleibt er 14 Tage aus', () => {
    const { f, el } = render('clubhub', { live: true });
    el.querySelector<HTMLButtonElement>('.ms-close')!.click();
    f.detectChanges();
    expect(shown(el)).toBeFalse();
    expect(shown(render('clubhub', { live: true }).el)).toBeFalse();
    localStorage.setItem(MOVED_BANNER_KEY, String(Date.now() - MOVED_BANNER_PAUSE_MS - 1000));
    expect(shown(render('clubhub', { live: true }).el)).toBeTrue();
  });

  it('hiddenOn: wartet die erste Navigation ab und folgt der Seite', async () => {
    const { f, el } = render('leaguehub', { live: true, hiddenOn: /^\/s\// });
    expect(shown(el)).withContext('Seite noch unbekannt').toBeFalse();
    for (const [url, visible] of [['/s/abc', false], ['/verein?ziel=/s/x', true], ['/s/abc?x=1', false]] as const) {
      await TestBed.inject(Router).navigateByUrl(url);
      f.detectChanges();
      expect(shown(el)).withContext(url).toBe(visible);
    }
  });

  it('reicht Oberfläche und prepareTarget an den Sprung weiter', async () => {
    const { f, el } = render('kidhub', { live: true });
    const prepare = () => undefined;
    f.componentRef.setInput('prepareTarget', prepare);
    el.querySelector<HTMLButtonElement>('.ms-go')!.click();
    await f.whenStable();
    expect(jumps).toEqual([[undefined, { surface: 'kidhub', prepare }]]);
  });
});
