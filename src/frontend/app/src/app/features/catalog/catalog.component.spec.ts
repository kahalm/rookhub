import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { CatalogComponent, videoDuration } from './catalog.component';
import { CatalogService } from './catalog.service';
import { AuthService } from '../../core/auth.service';
import { AdminService } from '../../core/admin.service';
import { SnackbarService } from '../../core/snackbar.service';
import { FriendsService } from '../../core/friends.service';
import { inFrame } from '../../testing/phone-frame';
import { setDarkTheme, textContrast } from '../../testing/contrast';

describe('CatalogComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [CatalogComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CatalogComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  // W3 F5-003: setGrants ERSETZT alle Freigaben — nach einem Ladefehler darf Speichern nichts entziehen.
  describe('Freigaben', () => {
    // Codereview F5-005: Besitzer ist, wer catalog.manage hat — hier bewusst KEIN Admin.
    function setup(getGrants: any, has: (p: string) => boolean = p => p === 'catalog.manage',
                   search = jasmine.createSpy('search').and.returnValue(of([])), open = true, requests: any[] = []) {
      const svc = {
        list: jasmine.createSpy('list').and.returnValue(of([])),
        getGrants,
        getRequests: jasmine.createSpy('getRequests').and.returnValue(of(requests)),
        setGrants: jasmine.createSpy('setGrants').and.returnValue(of({ userIds: [], groupIds: [] })),
      };
      const snackbar = { info: jasmine.createSpy('info') };
      const admin = {
        getUsers: () => of({ items: [], totalCount: 0 }),
        getGroups: jasmine.createSpy('getGroups').and.returnValue(of([])),
        getGroupOptions: jasmine.createSpy('getGroupOptions').and.returnValue(of([{ id: 1, name: 'Verein', memberCount: 2 }])),
      };
      TestBed.configureTestingModule({
        imports: [CatalogComponent],
        providers: [
          provideNoopAnimations(),
          provideRouter([]),
          provideTranslateService({ fallbackLang: 'en' }),
          { provide: CatalogService, useValue: svc },
          { provide: AuthService, useValue: { isAdmin: false, has } },
          { provide: AdminService, useValue: admin },
          { provide: SnackbarService, useValue: snackbar },
          { provide: FriendsService, useValue: { search } },
        ],
      });
      const fixture = TestBed.createComponent(CatalogComponent);
      fixture.detectChanges();
      if (open) { fixture.componentInstance.adminOpen = true; fixture.detectChanges(); }
      return { fixture, c: fixture.componentInstance, svc, snackbar, search, admin };
    }

    it('Ladefehler → Hinweis, Speichern-Knopf gesperrt, kein setGrants', () => {
      const { fixture, c, svc, snackbar } = setup(
        jasmine.createSpy('getGrants').and.returnValue(throwError(() => ({ status: 502 }))));
      expect(snackbar.info).toHaveBeenCalled();
      expect(c.grantsLoaded).toBeFalse();
      const btn: HTMLButtonElement = fixture.nativeElement.querySelector('.grant-selects button');
      expect(btn.disabled).toBeTrue();
      c.saveGrants();
      expect(svc.setGrants).not.toHaveBeenCalled();
    });

    it('nach erfolgreichem Laden speichert der Knopf den geladenen Satz', () => {
      const { fixture, c, svc } = setup(
        jasmine.createSpy('getGrants').and.returnValue(of({ userIds: [3], groupIds: [1] })));
      const btn: HTMLButtonElement = fixture.nativeElement.querySelector('.grant-selects button');
      expect(btn.disabled).toBeFalse();
      c.saveGrants();
      expect(svc.setGrants).toHaveBeenCalledWith({ userIds: [3], groupIds: [1] });
    });

    it('User per Suche (wie bei Freunden) freigeben und wieder entfernen', () => {
      const search = jasmine.createSpy('search').and.returnValue(of([
        { userId: 5, username: 'anna', displayName: 'Anna A', chessComUsername: 'annaC', lichessUsername: null, fideId: null, chessResultsId: null },
        { userId: 3, username: 'bert', displayName: null, chessComUsername: null, lichessUsername: null, fideId: null, chessResultsId: null },
      ]));
      const { fixture, c, svc } = setup(jasmine.createSpy('getGrants').and.returnValue(of({
        userIds: [3], groupIds: [], users: [{ userId: 3, username: 'bert', displayName: null }] })), undefined, search);
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelector('.granted-users')?.textContent).toContain('bert');

      c.searchQuery = 'a'; c.search();
      expect(search).not.toHaveBeenCalled();   // < 2 Zeichen
      c.searchQuery = 'an'; c.search();
      expect(search).toHaveBeenCalledWith('an');
      fixture.detectChanges();
      const rows = el.querySelectorAll('.search-row');
      expect(rows.length).toBe(2);
      expect(rows[0].textContent).toContain('chess.com: annaC');
      expect(rows[1].querySelector('.granted-mark')).not.toBeNull();   // bert schon freigegeben

      (rows[0].querySelector('button') as HTMLButtonElement).click();
      fixture.detectChanges();
      c.removeUser(3);
      c.saveGrants();
      expect(svc.setGrants).toHaveBeenCalledWith({ userIds: [5], groupIds: [] });
    });

    // F5-005-Nachlauf: die volle Gruppenliste verlangt groups.manage — der Katalog-Besitzer holt nur die Auswahl.
    it('catalog.manage ohne groups.manage: Gruppenauswahl aus getGroupOptions, nicht getGroups', () => {
      const { c, admin } = setup(jasmine.createSpy('getGrants').and.returnValue(of({ userIds: [], groupIds: [] })));
      expect(admin.getGroupOptions).toHaveBeenCalled();
      expect(admin.getGroups).not.toHaveBeenCalled();
      expect(c.groups).toEqual([{ id: 1, name: 'Verein', memberCount: 2 }]);
    });

    it('ohne catalog.manage: keine Besitzer-Karte, keine Besitzer-Abfragen', () => {
      const getGrants = jasmine.createSpy('getGrants').and.returnValue(of({ userIds: [], groupIds: [] }));
      const { fixture, svc } = setup(getGrants, () => false);
      expect(getGrants).not.toHaveBeenCalled();
      expect(svc.getRequests).not.toHaveBeenCalled();
      expect(fixture.nativeElement.querySelector('.grant-selects')).toBeNull();
    });
  });

  // UI-Sweep 2026-10-11 (d2-rk-catalog-freigaben-zuerst): Liste zuerst, Verwaltung zugeklappt darunter.
  describe('Freigabe-Verwaltung zugeklappt', () => {
    function make(requests: any[]) {
      const svc = {
        list: () => of([]),
        getGrants: () => of({ userIds: [3], groupIds: [], users: [{ userId: 3, username: 'bert', displayName: null }] }),
        getRequests: () => of(requests),
      };
      TestBed.configureTestingModule({
        imports: [CatalogComponent],
        providers: [
          provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
          { provide: CatalogService, useValue: svc },
          { provide: AuthService, useValue: { isAdmin: true, has: () => true } },
          { provide: AdminService, useValue: { getGroupOptions: () => of([]) } },
          { provide: SnackbarService, useValue: { info: () => {} } },
          { provide: FriendsService, useValue: { search: () => of([]) } },
        ],
      });
      const fixture = TestBed.createComponent(CatalogComponent);
      fixture.detectChanges();
      return fixture;
    }

    it('ohne offene Anforderungen: Liste vor der Verwaltung, Verwaltung zu, Kopf mit Zählern', () => {
      const fixture = make([]);
      const el: HTMLElement = fixture.nativeElement;
      const cards = Array.from(el.querySelectorAll('.catalog > mat-card'));
      expect(cards.length).toBe(2);
      expect(cards[0].classList.contains('admin-card')).toBeFalse();
      expect(cards[1].classList.contains('admin-card')).toBeTrue();
      const toggle = el.querySelector('.admin-toggle') as HTMLButtonElement;
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(toggle.textContent).toContain('catalog.admin.summaryUsersOne');
      expect(toggle.textContent).toContain('catalog.admin.summaryOpen');
      expect(el.querySelector('.grant-selects')).toBeNull();
      toggle.click();
      fixture.detectChanges();
      expect(el.querySelector('.grant-selects')).not.toBeNull();
      expect(el.querySelector('.admin-card .empty-state')).toBeNull();   // Leerzustände einzeilig
      expect(el.querySelector('.admin-card .muted-line')).not.toBeNull();
    });

    it('mit offenen Anforderungen gleich aufgeklappt', () => {
      const fixture = make([{ id: 1, requesterName: 'anna', itemType: 'course', itemId: 2, itemName: 'K' }]);
      const el: HTMLElement = fixture.nativeElement;
      expect(fixture.componentInstance.adminOpen).toBeTrue();
      expect(el.querySelector('.req-row')).not.toBeNull();
    });
  });

  // W5 F5-017: ein Ladefehler der Liste darf nicht wie „nichts freigegeben" aussehen.
  it('Ladefehler der Liste → Fehlerhinweis mit Erneut-Knopf statt Leertext', () => {
    const list = jasmine.createSpy('list').and.returnValues(throwError(() => ({ status: 500 })), of([]));
    TestBed.configureTestingModule({
      imports: [CatalogComponent],
      providers: [
        provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: CatalogService, useValue: { list } },
        { provide: AuthService, useValue: { isAdmin: false, has: () => false } },
        { provide: AdminService, useValue: {} },
        { provide: SnackbarService, useValue: { info: () => {} } },
      ],
    });
    const fixture = TestBed.createComponent(CatalogComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.loadError).toBeTrue();
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.textContent).not.toContain('catalog.empty');
    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(list).toHaveBeenCalledTimes(2);
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.textContent).toContain('catalog.empty');
  });
  describe('Videolänge', () => {
    it('videoDuration: Minuten unter einer Stunde, sonst Stunden und Minuten, gerundet', () => {
      expect(videoDuration(0)).toBeNull();
      expect(videoDuration(undefined)).toBeNull();
      expect(videoDuration(20)).toEqual({ key: 'catalog.videoMin', h: 0, m: 1 });      // nie „0 min“
      expect(videoDuration(2700)).toEqual({ key: 'catalog.videoMin', h: 0, m: 45 });
      expect(videoDuration(3599)).toEqual({ key: 'catalog.videoH', h: 1, m: 0 });      // nicht „0 h 60 min“
      expect(videoDuration(7200)).toEqual({ key: 'catalog.videoH', h: 2, m: 0 });
      expect(videoDuration(12000)).toEqual({ key: 'common.durationHourMin', h: 3, m: 20 });
    });

    it('Zeile mit Videos zeigt die Länge, Zeile ohne Videos nichts', () => {
      TestBed.configureTestingModule({
        imports: [CatalogComponent],
        providers: [
          provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
          { provide: CatalogService, useValue: { list: () => of([
            { ownerUserId: 5, ownerName: 'coach', itemType: 'course', itemId: 1, name: 'Mit Video', status: 'none', videoCount: 12, videoSeconds: 12000 },
            { ownerUserId: 5, ownerName: 'coach', itemType: 'course', itemId: 2, name: 'Ein Video', status: 'none', videoCount: 1, videoSeconds: 600 },
            { ownerUserId: 5, ownerName: 'coach', itemType: 'course', itemId: 3, name: 'Ohne Video', status: 'none', videoCount: 0, videoSeconds: 0 },
            { ownerUserId: 5, ownerName: 'coach', itemType: 'repertoire', itemId: 4, name: 'Alter Server', status: 'none' },
          ]) } },
          { provide: AuthService, useValue: { isAdmin: false, has: () => false } },
          { provide: AdminService, useValue: {} },
          { provide: SnackbarService, useValue: { info: () => {} } },
        ],
      });
      const fixture = TestBed.createComponent(CatalogComponent);
      fixture.detectChanges();
      const rows = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.item-row'));
      expect(rows.length).toBe(4);
      const video = rows.map(r => r.querySelector('.item-video'));
      expect(video[0]?.textContent).toContain('common.durationHourMin');
      expect(video[0]?.getAttribute('title')).toBe('catalog.videos');
      expect(video[1]?.textContent).toContain('catalog.videoMin');
      expect(video[1]?.getAttribute('title')).toBe('catalog.videosOne');
      expect(video[2]).toBeNull();
      expect(video[3]).toBeNull();
    });
  });

  // UI-Sweep z1 (z1-rk-catalog-leer): Leerzustand erklärt, wer freigibt, und bietet einen Weg weiter.
  it('leere Liste → Erklärung + Knopf „Zu meinen Kursen“', () => {
    TestBed.configureTestingModule({
      imports: [CatalogComponent],
      providers: [
        provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: CatalogService, useValue: { list: () => of([]) } },
        { provide: AuthService, useValue: { isAdmin: false, has: () => false } },
        { provide: AdminService, useValue: {} },
        { provide: SnackbarService, useValue: { info: () => {} } },
      ],
    });
    const fixture = TestBed.createComponent(CatalogComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.catalog-empty-text')?.textContent).toContain('catalog.emptyHint');
    const link = el.querySelector('.catalog-empty a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/courses');
    expect(link.textContent).toContain('catalog.toCourses');
  });

  // Design-Durchsicht d15: Zeilen und Freigaben, gerendert gemessen.
  describe('Darstellung', () => {
    const LONG = 'Endspiele für Fortgeschrittene, Band 2: Türme, Läufer und viele weitere Stellungen aus der Turnierpraxis';
    let host: HTMLElement;
    let dark = false;

    function render(opts: { items?: object[]; users?: object[]; requests?: object[] } = {}) {
      TestBed.configureTestingModule({
        imports: [CatalogComponent],
        providers: [
          provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
          { provide: CatalogService, useValue: {
            list: () => of(opts.items ?? [{ ownerUserId: 5, ownerName: 'coach', itemType: 'course', itemId: 1, name: LONG, status: 'pending' }]),
            getGrants: () => of({ userIds: opts.users ? [2] : [], groupIds: [], users: opts.users ?? [] }),
            getRequests: () => of(opts.requests ?? [{ id: 1, requesterName: 'anna', itemType: 'course', itemId: 2, itemName: LONG }]),
          } },
          { provide: AuthService, useValue: { isAdmin: true, has: () => true } },
          { provide: AdminService, useValue: { getGroupOptions: () => of([]) } },
          { provide: SnackbarService, useValue: { info: () => {} } },
          { provide: FriendsService, useValue: { search: () => of([]) } },
        ],
      });
      const t = TestBed.inject(TranslateService);
      t.setTranslation('en', { friends: { searchUsers: 'Nutzer suchen' }, catalog: { pending: 'Angefragt', open: 'Öffnen', request: 'Anfordern', videoMin: '{{m}} min', admin: { approve: 'Genehmigen', decline: 'Ablehnen' } } });
      t.use('en');
      const fixture = TestBed.createComponent(CatalogComponent);
      host = fixture.nativeElement;
      host.style.cssText = 'display:block;width:1200px';
      document.body.appendChild(host);
      fixture.detectChanges();
      return fixture;
    }
    const mid = (e: Element) => { const r = e.getBoundingClientRect(); return (r.top + r.bottom) / 2; };

    beforeEach(() => { dark = setDarkTheme(false); });
    afterEach(() => { setDarkTheme(dark); host?.remove(); });

    it('Anforderung am Handy: Knöpfe unter dem Text, nichts läuft über', () => {
      render();
      inFrame(host, 390, root => {
        root.style.width = 'auto';
        const row = root.querySelector('.req-row')!;
        expect(row.querySelector('.req-actions')!.getBoundingClientRect().top)
          .toBeGreaterThanOrEqual(row.querySelector('.req-text')!.getBoundingClientRect().bottom);
        expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
      });
    });

    it('breit: 8 px zwischen „Genehmigen“ und „Ablehnen“, „Speichern“ auf Höhe des Felds', () => {
      render();
      const [a, b] = Array.from(host.querySelectorAll('.req-actions button')).map(x => x.getBoundingClientRect());
      expect(b.left - a.right).toBeGreaterThanOrEqual(8);
      const grants = host.querySelector('.grant-selects')!;
      expect(Math.abs(mid(grants.querySelector('.mat-mdc-text-field-wrapper')!) - mid(grants.querySelector('button')!))).toBeLessThanOrEqual(1);
    });

    it('Suchfeld: kurze Beschriftung, die Suchfelder stehen als Zeile darunter', () => {
      render();
      inFrame(host, 390, root => {
        root.style.width = 'auto';
        const label = root.querySelector('.user-search mat-label')!.parentElement!;
        expect(label.textContent).toContain('Nutzer suchen');
        expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
        expect(root.querySelector('.search-hint')!.getBoundingClientRect().top)
          .toBeGreaterThanOrEqual(root.querySelector('.user-search .mat-mdc-text-field-wrapper')!.getBoundingClientRect().bottom);
      });
    });

    it('Status „Angefragt“: Symbol mittig zum Text, Kontrast hell und dunkel ≥ 4,5', () => {
      render();
      const pending = host.querySelector('.item-row .pending')!;
      expect(Math.abs(mid(pending.querySelector('mat-icon')!) - mid(pending.querySelector('span')!))).toBeLessThanOrEqual(1);
      for (const on of [false, true]) {
        setDarkTheme(on);
        expect(textContrast(pending)).withContext(on ? 'dunkel' : 'hell').toBeGreaterThanOrEqual(4.5);
      }
    });

    const ITEMS = [
      { name: 'Kurs A', status: 'shared', videoCount: 24, videoSeconds: 2700 },
      { name: LONG, status: 'none', videoCount: 1, videoSeconds: 600 },
      { name: 'Ohne Video', status: 'pending' },
      { name: 'Kurs B', status: 'pending', videoCount: 3, videoSeconds: 1200 },
    ].map((x, i) => ({ ownerUserId: 5, ownerName: 'coach', itemType: 'course', itemId: i + 1, ...x }));

    it('ab Tablet-Breite: Zeilen gleich hoch, Videolänge und Besitzer je in einer Spalte', () => {
      render({ items: ITEMS.map(x => ({ ...x, name: 'Kurs' })) });
      for (const width of [820, 1400]) {
        inFrame(host, width, root => {
          root.style.width = 'auto';
          const all = (sel: string) => Array.from(root.querySelectorAll(sel)).map(e => e.getBoundingClientRect());
          const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
          expect(all('.item-row').length).toBe(4);
          expect(spread(all('.item-row').map(r => r.height))).withContext(`Höhe, ${width} px`).toBeLessThanOrEqual(0.5);
          root.ownerDocument.documentElement.classList.add('eink');
          expect(spread(all('.item-row').map(r => r.height))).withContext(`Höhe auf E-Ink, ${width} px`).toBeLessThanOrEqual(0.5);
          root.ownerDocument.documentElement.classList.remove('eink');
          expect(spread(all('.item-owner').map(r => r.left))).withContext(`Besitzer, ${width} px`).toBeLessThanOrEqual(0.5);
          expect(spread(all('.item-video').map(r => r.left))).withContext(`Video, ${width} px`).toBeLessThanOrEqual(0.5);
          expect(spread(all('.item-row > a, .item-row > button, .item-row > .pending').map(r => r.right))).toBeLessThanOrEqual(0.5);
        });
      }
    });

    it('Name steht auf jeder Breite 12 px neben dem Symbol, auch auf E-Ink', () => {
      render({ items: ITEMS });
      for (const width of [390, 820, 1400]) for (const eink of [false, true]) inFrame(host, width, root => {
        root.style.width = 'auto';
        root.ownerDocument.documentElement.classList.toggle('eink', eink);
        for (const row of Array.from(root.querySelectorAll('.item-row'))) {
          const gap = row.querySelector('.item-name')!.getBoundingClientRect().left - row.querySelector('.type-icon')!.getBoundingClientRect().right;
          expect(gap).withContext(`${width} px, E-Ink ${eink}`).toBeCloseTo(12, 0);
        }
      });
    });

    it('langer Name bricht auf jeder Breite um, statt mit „…“ zu enden', () => {
      render({ items: ITEMS });
      for (const width of [360, 820, 1400]) {
        inFrame(host, width, root => {
          root.style.width = 'auto';
          const name = root.querySelectorAll<HTMLElement>('.item-name')[1];
          expect(name.textContent).toBe(LONG);
          expect(name.scrollWidth).withContext(`${width} px`).toBeLessThanOrEqual(name.clientWidth);
          expect(getComputedStyle(name).whiteSpace).not.toBe('nowrap');
          const row = name.parentElement!;
          expect(row.scrollWidth).withContext(`Zeile, ${width} px`).toBeLessThanOrEqual(row.clientWidth);
          expect(row.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(name.getBoundingClientRect().bottom);
        });
      }
    });

    it('Suchtreffer nennen die Dienste wie überall: „Lichess“ groß, „chess.com“ klein', () => {
      const c = render().componentInstance as unknown as { chessIdentities(u: unknown): string };
      const line = String(c.chessIdentities({ userId: 1, username: 'a', chessComUsername: 'muster', lichessUsername: 'muster' }));
      expect(line).toContain('chess.com: muster');
      expect(line).toContain('Lichess: muster');
    });

    it('Klarname im Nutzer-Chip: Kontrast hell und dunkel ≥ 4,5', () => {
      render({ users: [{ userId: 2, username: 'anna', displayName: 'Anna Beispiel' }] });
      for (const on of [false, true]) {
        setDarkTheme(on);
        expect(textContrast(host.querySelector('.chip-sub')!)).withContext(on ? 'dunkel' : 'hell').toBeGreaterThanOrEqual(4.5);
      }
    });

    it('Überschriften der Verwaltung: h2 größer als h3 größer als h4', () => {
      render();
      const size = (sel: string) => parseFloat(getComputedStyle(host.querySelector(sel)!).fontSize);
      expect(size('.admin-card h2 .admin-toggle')).toBe(size('.catalog > mat-card:not(.admin-card) h2'));
      expect(size('.admin-card h2 .admin-toggle')).toBeGreaterThan(size('.admin-card h3'));
      expect(size('.admin-card h3')).toBeGreaterThan(size('.admin-card h4'));
      expect(size('.admin-summary')).toBe(16);
    });

    it('ein gefüllter Hauptknopf je Ansicht: „Genehmigen“, sonst „Speichern“, sonst „Zu meinen Kursen“', () => {
      const fixture = render({ items: [] });
      const filled = () => Array.from(host.querySelectorAll('.mat-mdc-unelevated-button'))
        .map(b => (b.querySelector('.mdc-button__label') ?? b).textContent!.trim());
      expect(filled()).toEqual(['Genehmigen']);
      fixture.componentInstance.requests = [];
      fixture.detectChanges();
      expect(filled()).toEqual(['common.save']);
      fixture.componentInstance.adminOpen = false;
      fixture.detectChanges();
      expect(filled()).toEqual(['catalog.toCourses']);
    });
  });
});
