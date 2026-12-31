import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { SCROLL_RESTORE_TIMEOUT_MS, rememberScroll } from './scroll-memory';

/** „Zurück“ aus einer Trainerstunde landete am Anfang der Trefferliste statt beim Treffer (1.245.1). */
describe('rememberScroll', () => {
  let events: Subject<unknown>;
  let router: { events: Subject<unknown>; url: string };
  let win: { scrollY: number; innerHeight: number; height: number; scrolled: number[]; listeners: Map<string, () => void>; click: (e: Event) => void };

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 11, 31));
    events = new Subject();
    router = { events, url: '/liste' };
    win = { scrollY: 0, innerHeight: 700, height: 5000, scrolled: [], listeners: new Map(), click: () => undefined };
    const fake = {
      get scrollY() { return win.scrollY; }, innerHeight: 700,
      document: { documentElement: { get scrollHeight() { return win.height; } } },
      scrollTo: (o: ScrollToOptions) => win.scrolled.push(o.top!),
      setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms), clearTimeout: (t: number) => clearTimeout(t),
      addEventListener: (n: string, fn: (e?: Event) => void) => { if (n === 'click') win.click = fn; else win.listeners.set(n, fn); },
      removeEventListener: (n: string) => win.listeners.delete(n),
    };
    rememberScroll(router as unknown as Router, fake as unknown as Window);
    go(1, '/liste');
  });
  afterEach(() => jasmine.clock().uninstall());

  function go(id: number, url: string, back?: number): void {
    events.next(back === undefined ? new NavigationStart(id, url) : new NavigationStart(id, url, 'popstate', { navigationId: back }));
    router.url = url;
    events.next(new NavigationEnd(id, url, url));
  }
  function openDetailAt(y: number): void { win.scrollY = y; go(2, '/detail'); win.scrollY = 0; }

  it('wartet, bis die Liste geladen und die Seite hoch genug ist', () => {
    openDetailAt(1000);
    win.height = 700;
    go(3, '/liste', 1);
    jasmine.clock().tick(500);
    expect(win.scrolled).toEqual([]);
    win.height = 5000;
    jasmine.clock().tick(100);
    expect(win.scrolled).toEqual([1000]);
    expect(win.listeners.size).withContext('aufgeräumt').toBe(0);
  });

  it('der Zurück-Pfeil der App zählt wie „Zurück“', () => {
    openDetailAt(1000);
    const button = document.createElement('button');
    button.innerHTML = '<mat-icon>arrow_back</mat-icon> Zurück';
    win.click({ target: button.firstElementChild } as unknown as Event);
    go(3, '/liste');
    jasmine.clock().tick(100);
    expect(win.scrolled).toEqual([1000]);
  });

  it('ein gewöhnlicher Link rollt nicht', () => {
    openDetailAt(1000);
    go(3, '/liste');
    jasmine.clock().tick(SCROLL_RESTORE_TIMEOUT_MS + 100);
    expect(win.scrolled).toEqual([]);
  });

  it('rollt der Nutzer inzwischen selbst, springt nichts mehr', () => {
    openDetailAt(1000);
    win.height = 700;
    go(3, '/liste', 1);
    win.listeners.get('wheel')!();
    win.height = 5000;
    jasmine.clock().tick(500);
    expect(win.scrolled).toEqual([]);
  });

  it('gibt nach der Frist auf', () => {
    openDetailAt(1000);
    win.height = 700;
    go(3, '/liste', 1);
    jasmine.clock().tick(SCROLL_RESTORE_TIMEOUT_MS + 100);
    win.height = 5000;
    jasmine.clock().tick(500);
    expect(win.scrolled).toEqual([]);
  });

  it('dieselbe Nummer mit anderer Adresse (nach Neuladen) gilt nicht', () => {
    openDetailAt(1000);
    go(3, '/andere', 1);
    jasmine.clock().tick(500);
    expect(win.scrolled).toEqual([]);
  });
});
