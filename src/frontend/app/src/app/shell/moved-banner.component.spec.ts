import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../core/auth.service';
import { HandoffService } from '../core/handoff.service';
import { OfflineQueueService } from '../core/offline-queue.service';
import { PwaInstallService } from '../core/pwa-install.service';
import { useRealTranslations } from '../testing/real-translations';
import { of } from 'rxjs';
import { provideTranslateService } from '@ngx-translate/core';
import { MOVED_BANNER_KEY, MOVED_BANNER_PAUSE_MS, MovedBannerComponent, SITE_LOCATION } from './moved-banner.component';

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
