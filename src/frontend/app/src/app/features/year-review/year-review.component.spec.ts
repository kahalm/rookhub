import { provideHttpClient } from '@angular/common/http';
import { contrast, resolveColor, parseColor } from '../../testing/contrast';
import { atWindowWidth } from '../../testing/window-width';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { SharedYearReviewComponent } from './shared-year-review.component';
import { SlideDeckComponent, bestFormat } from './slides/slide-deck.component';
import { YearReviewOwnDialogComponent } from './year-review-own-dialog.component';
import { POLL_MS, YearReviewComponent } from './year-review.component';
import { defaultReviewYear, reviewSeasonYear } from './year-review.service';
import { emptyReview, sampleOwn, sampleReview } from './year-review.testing';

describe('Jahresrückblick: Seiten', () => {
  let http: HttpTestingController;
  let confirmed: boolean;
  const close = jasmine.createSpy('close');

  function setup(params: Record<string, string>) {
    confirmed = true;
    close.calls.reset();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap(params)) } },
        { provide: ConfirmService, useValue: { ask: () => of(confirmed) } },
        { provide: MAT_DIALOG_DATA, useValue: sampleOwn() }, { provide: MatDialogRef, useValue: { close } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  }
  async function own(data = sampleOwn()): Promise<ComponentFixture<YearReviewComponent>> {
    setup({ year: '2026' });
    if (!jasmine.isSpy(document.fonts.load)) spyOn(document.fonts, 'load').and.resolveTo([]);   // Karma liefert die Schriftdateien nicht aus
    const f = TestBed.createComponent(YearReviewComponent);
    f.autoDetectChanges();
    const refresh = http.expectOne('/api/year-review/2026/refresh');
    expect(refresh.request.body.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    refresh.flush({ pending: false });
    http.expectOne('/api/year-review/2026').flush(data);
    for (let i = 0; i < 40 && data.review.days.length && !f.nativeElement.querySelector('app-slide-deck'); i++) await new Promise(r => setTimeout(r, 50));
    await f.whenStable();
    return f;
  }
  const toggle = (f: ComponentFixture<unknown>, cls: string) => (f.nativeElement.querySelector(`.${cls} button`) as HTMLButtonElement).click();

  afterEach(() => http.verify());

  it('Jahresvorgabe: laufendes Jahr, im Januar das vorige; Dashboard nur Dezember und Januar', () => {
    setup({});
    expect(defaultReviewYear(new Date(2026, 5, 1))).toBe(2026);
    expect(defaultReviewYear(new Date(2027, 0, 31))).toBe(2026);
    expect(reviewSeasonYear(new Date(2026, 10, 30))).toBeNull();
    expect(reviewSeasonYear(new Date(2026, 11, 1))).toBe(2026);
    expect(reviewSeasonYear(new Date(2027, 0, 31))).toBe(2026);
    expect(reviewSeasonYear(new Date(2027, 1, 1))).toBeNull();
  });

  it('Speichern, während noch nachgefragt wird: die ältere Antwort überschreibt es nicht, nachgefragt wird weiter', async () => {
    const pending = sampleOwn({ externalPending: true });
    const f = await own(pending);
    jasmine.clock().install();
    try {
      f.componentInstance['stop']();
      f.componentInstance['show'](pending);
      jasmine.clock().tick(POLL_MS);
      const poll = http.expectOne('/api/year-review/2026');
      toggle(f, 'name-toggle');
      const saved = { ...pending, settings: { ...pending.settings, hideOpponent: !pending.settings.hideOpponent } };
      http.expectOne(r => r.method === 'PUT').flush(saved);
      if (!poll.cancelled) poll.flush(pending);
      expect(f.componentInstance.own()!.settings.hideOpponent).toBe(saved.settings.hideOpponent);
      jasmine.clock().tick(POLL_MS);
      http.expectOne('/api/year-review/2026').flush({ ...saved, externalPending: false });
      expect(f.componentInstance.polling()).toBeFalse();
    } finally { jasmine.clock().uninstall(); }
  });

  it('Link einschalten, während noch nachgefragt wird: der Link bleibt stehen', async () => {
    const pending = sampleOwn({ externalPending: true, shareToken: null });
    const f = await own(pending);
    jasmine.clock().install();
    try {
      f.componentInstance['stop']();
      f.componentInstance['show'](pending);
      jasmine.clock().tick(POLL_MS);
      const poll = http.expectOne('/api/year-review/2026');
      toggle(f, 'link-toggle');
      http.expectOne(r => r.method !== 'GET').flush({ token: 'Ab12' });
      if (!poll.cancelled) poll.flush(pending);
      expect(f.componentInstance.own()!.shareToken).toBe('Ab12');
      f.componentInstance['stop']();
    } finally { jasmine.clock().uninstall(); }
  });

  it('zeigt Folien und Bilder; Pfeiltasten blättern', async () => {
    const f = await own();
    expect(f.nativeElement.querySelectorAll('app-slide-deck .slide').length).toBe(11);
    expect(f.nativeElement.querySelectorAll('app-slide-gallery figure').length).toBe(11);
    const deck: SlideDeckComponent = f.debugElement.query(By.directive(SlideDeckComponent)).componentInstance;
    const go = spyOn(deck, 'go');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(go).toHaveBeenCalledWith(1);
  });

  it('d14: am Laptop (768 px hoch) liegt die Blätterzeile unter der Folie im Fenster, auch mit Hinweiszeile', async () => {
    Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 768 });
    try {
      const f = await own(sampleOwn({ externalMissing: ['lichess'] } as never));
      await new Promise(r => setTimeout(r, 100));
      // Feste Lage: im Gesamtlauf stehen sonst Reste anderer Tests darüber.
      Object.assign(f.nativeElement.style, { position: 'absolute', top: '64px', left: '0', width: '1240px' });
      window.dispatchEvent(new Event('resize'));
      await f.whenStable();
      const controls = f.nativeElement.querySelector('app-slide-deck .controls') as HTMLElement;
      expect(controls.getBoundingClientRect().bottom + window.scrollY).toBeLessThanOrEqual(768);
      expect(f.nativeElement.querySelector('app-slide-deck .slide').getBoundingClientRect().height).toBeGreaterThan(300);
    } finally { delete (document.documentElement as unknown as { clientHeight?: number }).clientHeight; }
  });

  it('fehlt das Einhorn, verschwindet das Symbol für kaputte Bilder; Titel und Name bleiben', async () => {
    const f = await own();
    for (const part of ['app-slide-deck', 'app-slide-gallery']) {
      const image: SVGImageElement = f.nativeElement.querySelector(part + ' image.unicorn');
      image.dispatchEvent(new Event('error'));
      expect(getComputedStyle(image).display).withContext(part).toBe('none');
      expect(image.closest('svg')!.querySelectorAll('text').length).withContext(part).toBeGreaterThan(2);
    }
  });

  it('ohne Daten: leerer Zustand mit genau einem Weg weiter, kein Teilen', async () => {
    const f = await own(sampleOwn({ review: emptyReview() }));
    expect(f.nativeElement.querySelector('.empty')).not.toBeNull();
    expect([...f.nativeElement.querySelectorAll('.empty-links a')].map((a: Element) => a.getAttribute('href'))).toEqual(['/puzzles']);
    expect(f.nativeElement.querySelector('.link-toggle')).toBeNull();
  });

  it('Links im Hinweis und der Teilen-Link tragen den Akzent statt der Browserfarbe', async () => {
    const f = await own(sampleOwn({ externalMissing: ['fide'], externalPending: false, shareToken: 'abc' }));
    for (const sel of ['.note a', '.link a'])
      expect(parseColor(getComputedStyle(f.nativeElement.querySelector(sel)).color)).withContext(sel).toEqual(resolveColor('var(--rh-accent)'));
  });

  it('Link einschalten zeigt ihn, Ausschalten nimmt ihn weg', async () => {
    const f = await own();
    expect(f.nativeElement.querySelector('.link')).toBeNull();
    toggle(f, 'link-toggle');
    const on = http.expectOne('/api/year-review/2026/share');
    expect(on.request.body).toEqual({ enabled: true });
    on.flush({ token: 'abc' });
    await f.whenStable();
    expect(f.nativeElement.querySelector('.link a').href).toBe(location.origin + '/year/abc');
    toggle(f, 'link-toggle');
    http.expectOne(r => r.body?.enabled === false).flush({ token: null });
    await f.whenStable();
    expect(f.nativeElement.querySelector('.link')).toBeNull();
  });

  it('Ausschalten abgelehnt: Link bleibt, Schalter bleibt an, keine Anfrage', async () => {
    const f = await own(sampleOwn({ shareToken: 'abc' }));
    confirmed = false;
    toggle(f, 'link-toggle');
    await f.whenStable();
    expect(f.nativeElement.querySelector('.link')).not.toBeNull();
    expect(f.nativeElement.querySelector('.link-toggle button').getAttribute('aria-checked')).toBe('true');
  });

  it('Gegnername abschalten speichert nur dieses Feld anders', async () => {
    const data = sampleOwn();
    data.settings.chessableMinutes = 90;
    const f = await own(data);
    toggle(f, 'name-toggle');
    const put = http.expectOne({ method: 'PUT', url: '/api/year-review/2026/settings' });
    expect(put.request.body).toEqual({ ...data.settings, hideOpponent: true });
    put.flush(data);
  });

  it('unbekanntes Jahr ist kein Ladefehler', async () => {
    setup({ year: '1999' });
    const f = TestBed.createComponent(YearReviewComponent);
    f.autoDetectChanges();
    http.expectOne('/api/year-review/1999/refresh').flush(null, { status: 404, statusText: 'x' });
    http.expectOne('/api/year-review/1999').flush(null, { status: 404, statusText: 'x' });
    await f.whenStable();
    expect(f.componentInstance.unknownYear()).toBeTrue();
    expect(f.nativeElement.querySelector('app-load-error')).toBeNull();
  });

  it('öffentliche Seite: ausgeschalteter Link zeigt den Hinweis, Serverfehler den Ladefehler', async () => {
    setup({ token: 'weg' });
    const f = TestBed.createComponent(SharedYearReviewComponent);
    f.autoDetectChanges();
    http.expectOne('/api/year-review/shared/weg').flush(null, { status: 404, statusText: 'x' });
    await f.whenStable();
    expect(f.nativeElement.querySelector('app-share-unavailable')).not.toBeNull();
    f.componentInstance.load();
    http.expectOne('/api/year-review/shared/weg').flush(null, { status: 500, statusText: 'x' });
    await f.whenStable();
    expect(f.nativeElement.querySelector('app-share-unavailable')).toBeNull();
    expect(f.componentInstance.failed()).toBeTrue();
    f.componentInstance.load();
    http.expectOne('/api/year-review/shared/weg').flush(sampleReview());
    await f.whenStable();
    expect(f.nativeElement.querySelector('app-slide-show')).not.toBeNull();
    expect(f.nativeElement.querySelector('mat-slide-toggle')).toBeNull();
  });

  async function shared(): Promise<ComponentFixture<SharedYearReviewComponent>> {
    setup({ token: 'abc' });
    if (!jasmine.isSpy(document.fonts.load)) spyOn(document.fonts, 'load').and.resolveTo([]);
    const f = TestBed.createComponent(SharedYearReviewComponent);
    f.autoDetectChanges();
    http.expectOne('/api/year-review/shared/abc').flush(sampleReview());
    for (let i = 0; i < 40 && !f.nativeElement.querySelector('app-slide-deck'); i++) await new Promise(r => setTimeout(r, 50));
    await f.whenStable();
    return f;
  }

  it('öffentliche Seite: nur die Folien ab der ersten, keine Bilder zum Teilen, kein Werkzeug des Besitzers', async () => {
    const f = await shared(), el: HTMLElement = f.nativeElement;
    expect(el.querySelectorAll('app-slide-deck .slide').length).toBe(11);
    expect(el.querySelector('.count')!.textContent).toContain('1 / 11');
    expect(el.querySelector('app-slide-gallery, figure, h2, .share, .edit, mat-slide-toggle')).toBeNull();
    expect(document.body.classList).toContain('slide-stage-mode');
    f.destroy();
    expect(document.body.classList).not.toContain('slide-stage-mode');
  });

  it('öffentliche Seite: auf der letzten Folie endet das Blättern, Gäste sehen dort „Konto anlegen“', async () => {
    const f = await shared(), el: HTMLElement = f.nativeElement;
    const deck: SlideDeckComponent = f.debugElement.query(By.directive(SlideDeckComponent)).componentInstance;
    const join = el.querySelector<HTMLElement>('a[href="/register"]')!, next = el.querySelector<HTMLButtonElement>('.step.on')!;
    expect(getComputedStyle(join).visibility).toBe('hidden');
    expect(next.disabled).toBeFalse();
    deck.index.set(10);
    await f.whenStable();
    expect(getComputedStyle(join).visibility).toBe('visible');
    expect(next.disabled).toBeTrue();
    // d16-rk-rueckblick-buehne-weiter-gesperrt-kontrast: gedämpft, aber lesbar — am Handy wie am Laptop.
    for (const width of [390, 1366]) atWindowWidth(width, () => {
      const cs = getComputedStyle(next), color = parseColor(cs.color);
      expect(cs.opacity).toBe('1');
      expect(parseColor(cs.backgroundColor)[3]).toBe(0);
      expect(contrast(color, [0, 0, 0, 1])).withContext(width + ' px').toBeGreaterThanOrEqual(4.5);
      expect(color).withContext(width + ' px').not.toEqual(resolveColor(deck.accent));
    });
    expect(getComputedStyle(next).borderTopStyle).toBe('dashed');
  });

  it('öffentliche Seite ohne Daten: Leerzustand im normalen Rahmen', async () => {
    setup({ token: 'abc' });
    const f = TestBed.createComponent(SharedYearReviewComponent);
    f.autoDetectChanges();
    http.expectOne('/api/year-review/shared/abc').flush(emptyReview());
    await f.whenStable();
    expect(f.nativeElement.querySelector('.empty')).not.toBeNull();
    expect(document.body.classList).not.toContain('slide-stage-mode');
  });

  it('das Format der Bühne folgt der Fläche', () => {
    setup({});
    expect(bestFormat(1264, 730)).toBe('wide');
    expect(bestFormat(374, 680)).toBe('story');
    expect(bestFormat(752, 860)).toBe('post');
    expect(bestFormat(700, 280)).toBe('wide');
    // Nahe der Grenze bleibt, was gerade zu sehen ist; erst deutlich daneben wird gewechselt.
    expect([bestFormat(760, 560), bestFormat(760, 560, 'wide'), bestFormat(760, 560, 'post')]).toEqual(['wide', 'wide', 'post']);
    expect(bestFormat(760, 400, 'post')).toBe('wide');
  });

  for (const stage of [true, false]) it(`Größe geändert (${stage ? 'Bühne' : 'eigene Seite'}): das Format wechselt, die Folie bleibt`, async () => {
    setup({});
    // Die eigene Seite rechnet mit der Fensterhöhe, und die ist je Chrome-Fassung anders (900er-Fenster: 685 bis 900 px).
    const root = document.documentElement;
    Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => 900 });
    try {
    const f = TestBed.createComponent(SlideDeckComponent), host: HTMLElement = f.nativeElement;
    Object.assign(host.style, { position: 'absolute', top: '60px', left: '0' });
    const slides = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, title: id, description: id, svg: (x: string) => `<svg viewBox="0 0 1 1"><text>${id}-${x}</text></svg>` }));
    f.componentRef.setInput('slides', slides);
    f.componentRef.setInput('stage', stage);
    const size = async (w: number, h: number) => {
      host.style.width = w + 'px';
      if (stage) host.style.height = h + 'px';
      for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 50));
      await f.whenStable();
    };
    f.autoDetectChanges();
    await size(1200, 700);
    expect(f.componentInstance.format()).toBe('wide');
    f.componentInstance.track().nativeElement.scrollTo({ left: 3 * f.componentInstance.track().nativeElement.clientWidth, behavior: 'instant' });
    await size(1200, 700);
    for (const [w, h, format] of [[360, 700, 'story'], [1200, 700, 'wide'], [700, 800, 'post'], [360, 700, 'story']] as const) {
      await size(w, h);
      const t = f.componentInstance.track().nativeElement;
      expect(f.componentInstance.format()).withContext(`${w}x${h}`).toBe(format);
      expect(f.componentInstance.index()).withContext(`${w}x${h}`).toBe(3);
      expect(Math.abs(t.scrollLeft - 3 * t.clientWidth)).toBeLessThan(2);
      expect(host.querySelectorAll('.slide')[3].textContent).toBe('d-' + format);
    }
    } finally { delete (root as { clientHeight?: number }).clientHeight; }
  });

  describe('eigene Angaben', () => {
    function dialog() {
      setup({});
      const f = TestBed.createComponent(YearReviewOwnDialogComponent);
      http.expectOne('/api/year-review/2026/wins').flush([{ id: 7, opponent: 'B', opponentTitle: null, opponentRating: 2000, date: null, event: null }]);
      return f.componentInstance;
    }

    it('rechnet Stunden in Minuten; ein Titel ohne gewählte Partie gehört zur automatischen', () => {
      const c = dialog();
      c.offline.set(1.5);
      c.title.set('GM');
      c.save();
      const put = http.expectOne('/api/year-review/2026/settings');
      expect(put.request.body.extraOfflineMinutes).toBe(90);
      expect(put.request.body.chessableMinutes).toBeNull();
      expect([put.request.body.bestWinGameId, put.request.body.bestWinTitle]).toEqual([7, 'GM']);
      const saved = sampleOwn();
      put.flush(saved);
      expect(close).toHaveBeenCalledWith(saved);
    });

    it('halbe oder verkehrte Serie und negative Zahlen gehen nicht zum Server', () => {
      const c = dialog();
      c.streakFrom.set(new Date(2026, 2, 5));
      c.save();
      expect(c.problem()).toBe('yearReview.own.badStreak');
      c.streakTo.set(new Date(2026, 2, 1));
      expect(c.problem()).toBe('yearReview.own.badStreak');
      c.streakTo.set(new Date(2026, 2, 9));
      expect(c.problem()).toBeNull();
      c.offline.set(-1);
      expect(c.problem()).toBe('yearReview.own.badNumber');
    });
  });
});
