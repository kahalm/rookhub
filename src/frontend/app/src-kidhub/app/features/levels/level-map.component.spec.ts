import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Event, NavigationEnd, provideRouter, Router, Scroll } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { of, Subject, throwError } from 'rxjs';
import { KidsLevel } from '../../core/kids-api.service';
import { LevelMapComponent, NUDGE_MS, SCROLL_FROM_LEVEL } from './level-map.component';
import { KidsApiService } from '../../core/kids-api.service';
import { contrast, parseColor } from '@rh/testing/contrast';

describe('LevelMapComponent', () => {
  const KEY = 'rh-kids-progress-v1';
  let api: jasmine.SpyObj<KidsApiService>;

  beforeEach(() => {
    localStorage.removeItem(KEY);
    api = jasmine.createSpyObj<KidsApiService>('KidsApiService', ['levels']);
    TestBed.configureTestingModule({
      imports: [LevelMapComponent],
      providers: [provideRouter([]), provideTranslateService({ fallbackLang: 'en' }), { provide: KidsApiService, useValue: api }],
    });
  });
  afterEach(() => localStorage.removeItem(KEY));

  /** Codereview 2026-09-29, F7-011: im Fehlerfall stand nur ein Satz da — ein Kind, das nicht liest, kam nicht weiter. */
  it('Ladefehler: Fehlerkachel mit „Nochmal", das die Stufen neu holt', () => {
    api.levels.and.returnValues(
      throwError(() => new Error('500')),
      of([{ level: 1, theme: 'mate1', puzzleCount: 10 }, { level: 2, theme: 'promote', puzzleCount: 10 }]),
    );
    const f = TestBed.createComponent(LevelMapComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const again = el.querySelector<HTMLButtonElement>('kid-error button.again');
    expect(again).withContext('Knopf „Nochmal"').not.toBeNull();
    expect(el.querySelector('.grid')).toBeNull();

    again!.click();
    f.detectChanges();

    expect(api.levels).toHaveBeenCalledTimes(2);
    expect(el.querySelector('kid-error')).toBeNull();
    expect(el.querySelectorAll('.grid li').length).toBe(2);
  });

  /** UI-Sweep 2026-10-11 (r2-k-level-run): eine angefangene Stufe sah aus wie eine nie begonnene. */
  it('angefangene Stufe: Balken und „Aufgabe n von m" statt leerer Sterne; fertige und neue Stufen zeigen Sterne', () => {
    localStorage.setItem(KEY, JSON.stringify({ levels: { '1': { stars: 3, runIndex: 0, runMistakes: 0 },
      '2': { stars: 0, runIndex: 4, runMistakes: 1 } }, courses: {} }));
    api.levels.and.returnValue(of([{ level: 1, theme: 'mate1', puzzleCount: 10 }, { level: 2, theme: 'promote', puzzleCount: 10 },
      { level: 3, theme: 'mate1', puzzleCount: 10 }]));
    const f = TestBed.createComponent(LevelMapComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const tiles = el.querySelectorAll<HTMLElement>('.grid li .level');
    expect(tiles[0].querySelector('.row')).not.toBeNull();
    expect(tiles[0].querySelector('.run')).toBeNull();
    expect(tiles[1].querySelector('.row')).toBeNull();
    expect(tiles[1].querySelector('.run-text .run-long')?.textContent).toContain('kids.levels.runAt');
    // z1-k-level-run-wrap: Kurztext fürs Handy daneben (per CSS umgeschaltet)
    expect(tiles[1].querySelector('.run-text .run-short')?.textContent).toContain('kids.levels.runAtShort');
    expect(tiles[1].querySelector<HTMLElement>('.fill')!.style.width).toBe('40%');
    expect(f.componentInstance.tiles()[1]).toEqual(jasmine.objectContaining({ run: 4, total: 10 }));
    expect(tiles[2].querySelector('.run')).toBeNull();
  });

  /** d16-k-sterne-nur-ueber-farbe: erreichte und fehlende Sterne unterschieden sich nur durch Gelb gegen Hellgrau. */
  it('geschaffte Stufe: fehlende Sterne als Umriss, die Sternzahl steht im aria-label', () => {
    TestBed.inject(TranslateService).setTranslation('en', { kids: { levels: { level: 'Level {{level}}', stars: '{{stars}} stars', starsOne: '1 star' } } });
    TestBed.inject(TranslateService).use('en');
    localStorage.setItem(KEY, JSON.stringify({ levels: { '1': { stars: 2, runIndex: 0, runMistakes: 0 },
      '2': { stars: 1, runIndex: 0, runMistakes: 0 } }, courses: {} }));
    api.levels.and.returnValue(of([1, 2, 3].map(level => ({ level, theme: 'mate1' as const, puzzleCount: 10 }))));
    const f = TestBed.createComponent(LevelMapComponent);
    f.detectChanges();
    const tiles = Array.from((f.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.grid li .level'));
    expect(tiles.map(t => t.querySelector('.row')!.textContent!.replace(/\s/g, ''))).toEqual(['★★☆', '★☆☆', '☆☆☆']);
    expect(tiles[0].getAttribute('aria-label')).toMatch(/^Level 1 – .+ – 2 stars$/);
    expect(tiles[1].getAttribute('aria-label')).toMatch(/^Level 2 – .+ – 1 star$/);
    expect(tiles[2].getAttribute('aria-label')).not.toContain('star');
  });

  /** Codereview 2026-09-29, F7-012: gesperrte Stufen waren ein span ohne Handler — ein Tipp bewirkte nichts, der
   *  Hinweis „Schaff zuerst die Stufe davor!" erschien nur beim Direktaufruf der Adresse. */
  it('Tipp auf eine gesperrte Stufe: sie wackelt und der Hinweis erscheint, kurz darauf ist er wieder weg', fakeAsync(() => {
    api.levels.and.returnValue(of([{ level: 1, theme: 'mate1', puzzleCount: 10 }, { level: 2, theme: 'promote', puzzleCount: 10 }]));
    const f = TestBed.createComponent(LevelMapComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const locked = el.querySelector<HTMLButtonElement>('button.level.locked');
    expect(locked).withContext('gesperrte Stufe als Knopf').not.toBeNull();
    expect(locked!.getAttribute('aria-disabled')).toBe('true');
    expect(el.querySelector('[role="status"]')?.textContent?.trim()).toBe('');

    locked!.click();
    f.detectChanges();
    expect(locked!.classList).toContain('nudge');
    expect(el.querySelector('[role="status"] .toast')?.textContent).toContain('kids.levels.lockedHint');

    tick(NUDGE_MS);
    f.detectChanges();
    expect(locked!.classList).not.toContain('nudge');
    expect(el.querySelector('.toast')).toBeNull();
  }));

  /** UI-Sweep 2026-10-10 (k-locked-contrast): Nummer, Schloss und Name gesperrter Stufen waren hellgrau auf fast Weiss. */
  it('gesperrte Stufe: Text mit 4,5:1, Schloss als Abzeichen, Thema bleibt sichtbar, Kachel nicht durchsichtig', () => {
    api.levels.and.returnValue(of([{ level: 1, theme: 'mate1', puzzleCount: 10 }, { level: 2, theme: 'promote', puzzleCount: 10 }]));
    const f = TestBed.createComponent(LevelMapComponent);
    f.detectChanges();
    const locked = (f.nativeElement as HTMLElement).querySelector<HTMLElement>('button.level.locked')!;
    const style = getComputedStyle(locked);
    expect(Number(style.opacity)).toBe(1);
    const bg = parseColor(style.backgroundColor);
    for (const part of ['.num', '.name']) {
      const color = parseColor(getComputedStyle(locked.querySelector(part)!).color);
      expect(contrast(color, bg)).withContext(part).toBeGreaterThanOrEqual(4.5);
    }
    const badge = locked.querySelector<HTMLElement>('.lock')!;
    expect(badge.textContent).toContain('🔒');
    expect(getComputedStyle(badge).position).toBe('absolute');
    expect(locked.querySelector('.icon')!.textContent).not.toContain('🔒');
  });

  /** Karte in einem iframe `w`×`h` — `bodyStyle` setzt `--kid-wide-max` wie die App-Huelle ab 2400 px. */
  function gridAt(host: HTMLElement, w: number, h: number, bodyStyle = '') {
    const css = Array.from(document.styleSheets).map(sheet => {
      try { return Array.from(sheet.cssRules).map(r => r.cssText).join('\n'); } catch { return ''; }
    }).join('\n');
    const frame = document.createElement('iframe');
    frame.style.cssText = `position: fixed; left: ${-w - 50}px; top: 0; width: ${w}px; height: ${h}px; border: 0;`;
    document.body.appendChild(frame);
    try {
      const doc = frame.contentDocument!;
      doc.open();
      doc.write(`<!doctype html><html style="scrollbar-gutter:auto"><head><style>${css}</style></head><body style="margin:0;${bodyStyle}">${host.outerHTML}</body></html>`);
      doc.close();
      const tiles = Array.from(doc.querySelectorAll('.grid li')).map(t => t.getBoundingClientRect());
      const top = Math.round(tiles[0].top);
      return {
        host: doc.body.firstElementChild!.getBoundingClientRect().width,
        width: tiles[0].width,
        perRow: tiles.filter(r => Math.round(r.top) === top).length,
        name: parseFloat(frame.contentWindow!.getComputedStyle(doc.querySelector('.level .name')!).fontSize),
      };
    } finally {
      frame.remove();
    }
  }

  /** a1-k-ultrawide-raster: ab 2400 px 1880 px breit und größere Kacheln (≥ 170 px, ≤ 10 je Reihe); 1920 px wie bisher. */
  it('Breitbild-Stufe: größere Kacheln statt nur mehr Spalten, 1920 px unverändert', () => {
    api.levels.and.returnValue(of(Array.from({ length: 40 }, (_, i) => ({ level: i + 1, theme: 'mate1' as const, puzzleCount: 10 }))));
    const f = TestBed.createComponent(LevelMapComponent);
    f.detectChanges();
    const host = f.nativeElement as HTMLElement;
    const uw = gridAt(host, 3440, 1440, '--kid-wide-max: 1880px;');
    expect(uw.host).toBeCloseTo(1880, 0);
    expect(uw.width).toBeGreaterThanOrEqual(170);
    expect(uw.perRow).toBeLessThanOrEqual(10);
    expect(uw.name).toBeCloseTo(19.2, 1);
    const hd = gridAt(host, 1920, 1080);
    expect(hd.host).toBeCloseTo(1440, 0);
    expect(hd.width).toBeLessThan(170);
    expect(hd.name).toBeLessThan(19);
  });
});

/**
 * Codereview 2026-09-29, UX-063: am Handy ist die Karte 3 251 px lang (40 Stufen, 2 Spalten) und blieb beim Oeffnen oben —
 * bei Fortschritt bis Stufe 24 lag die aktuelle Stufe 25 bei y = 1 951 px, sichtbar waren nur die fertigen Stufen 1–10.
 */
describe('LevelMapComponent — Sprung zur aktuellen Stufe', () => {
  const KEY = 'rh-kids-progress-v1';
  const LADDER: KidsLevel[] = Array.from({ length: 40 }, (_, i) => ({ level: i + 1, theme: 'mate1', puzzleCount: 10 }));
  let calls: string[];

  /** Stufen 1 … `done` geschafft. */
  function progressUpTo(done: number): void {
    const levels = Object.fromEntries(Array.from({ length: done }, (_, i) => [i + 1, { stars: 3, runIndex: 0, runMistakes: 0 }]));
    localStorage.setItem(KEY, JSON.stringify({ levels, courses: {} }));
  }

  function setup(): void {
    const api = jasmine.createSpyObj<KidsApiService>('KidsApiService', ['levels']);
    api.levels.and.returnValue(of(LADDER));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'levels', component: LevelMapComponent }]),
        provideTranslateService({ fallbackLang: 'en' }), { provide: KidsApiService, useValue: api },
      ],
    });
    calls = [];
    spyOn(Element.prototype, 'scrollIntoView').and.callFake(function (this: Element) {
      calls.push('current:' + this.querySelector('.num')?.textContent);
    });
  }
  afterEach(() => localStorage.removeItem(KEY));

  it('Stufe 25 offen: die Karte springt beim Oeffnen zu ihr', () => {
    progressUpTo(24);
    setup();
    const f = TestBed.createComponent(LevelMapComponent);
    f.detectChanges();
    expect(calls).toEqual(['current:25']);
    expect((Element.prototype.scrollIntoView as jasmine.Spy).calls.mostRecent().args[0]).toEqual({ block: 'center' });

    f.detectChanges();
    expect(calls).withContext('nur einmal je Oeffnen').toEqual(['current:25']);
  });

  it(`aktuelle Stufe unter ${SCROLL_FROM_LEVEL}: kein Sprung, sie steht ohnehin oben`, () => {
    progressUpTo(SCROLL_FROM_LEVEL - 2);
    setup();
    TestBed.createComponent(LevelMapComponent).detectChanges();
    expect(calls).toEqual([]);
  });

  /** Der Router stellt nach jeder Navigation an den Seitenanfang (`scrollPositionRestoration: 'top'`) und meldet das
   *  mit `Scroll` — ein Sprung davor waere gleich wieder weg. (Den Scroller selbst startet erst das echte Bootstrap.) */
  it('per Navigation geoeffnet: springt erst nach dem Scroll-Ereignis des Routers', async () => {
    progressUpTo(24);
    setup();
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/levels', LevelMapComponent);
    harness.detectChanges();
    expect(calls).withContext('vor dem Scroll-Ereignis').toEqual([]);

    (TestBed.inject(Router).events as Subject<Event>).next(new Scroll(new NavigationEnd(1, '/levels', '/levels'), null, null));
    harness.detectChanges();
    expect(calls).toEqual(['current:25']);
  });
});
