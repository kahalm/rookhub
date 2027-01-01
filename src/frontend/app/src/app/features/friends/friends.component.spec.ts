import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { of, Subject, throwError } from 'rxjs';
import { FriendsComponent } from './friends.component';
import { ChallengeService } from '../../core/challenge.service';
import { RevengeService } from '../../core/revenge.service';
import { SnackbarService } from '../../core/snackbar.service';
import { InAppNotificationService } from '../../core/in-app-notification.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';

describe('FriendsComponent search race', () => {
  let component: FriendsComponent;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ChallengeService, useValue: { getIncoming: () => of([]), getOutgoing: () => of([]) } },
        { provide: RevengeService, useValue: { getNotifications: () => of([]), markSeen: () => of(null) } },
        { provide: SnackbarService, useValue: { info: () => {}, success: () => {} } },
      ],
    });
    // Template entfernen — wir testen nur die Such-Logik der Klasse, nicht das Rendering.
    TestBed.overrideComponent(FriendsComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(FriendsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges(); // ngOnInit
    httpMock = TestBed.inject(HttpTestingController);
    // ngOnInit-Loads abräumen (Challenges/Revenge sind gestubbt → kein HTTP).
    httpMock.expectOne('/api/friends').flush([]);
    httpMock.expectOne('/api/friends/requests').flush([]);
    httpMock.expectOne('/api/friends/requests/sent').flush([]);
  });

  afterEach(() => httpMock.verify());

  it('cancels an in-flight search when a newer one starts (latest wins)', () => {
    component.searchQuery = 'ab';
    component.search();
    const stale = httpMock.expectOne(r => r.url.endsWith('q=ab'));

    component.searchQuery = 'abc';
    component.search();
    const latest = httpMock.expectOne(r => r.url.endsWith('q=abc'));

    expect(stale.cancelled).toBeTrue();          // switchMap brach die alte Anfrage ab
    latest.flush([{ userId: 1, username: 'abc' } as any]);
    expect(component.searchResults.length).toBe(1);
    expect(component.searchResults[0].username).toBe('abc');
  });

  it('ignores queries shorter than 2 chars (no request) and says why', () => {
    component.searchResults = [{ userId: 1, username: 'old' } as any];
    component.searchQuery = 'a ';
    component.search();
    httpMock.expectNone(r => r.url.includes('/friends/search'));
    expect(component.searchResults).toEqual([]);
    expect(component.searchNote).toBe('short');
  });

  it('reports a search without hits and clears the note with the next hit', () => {
    component.searchQuery = 'zzz';
    component.search();
    httpMock.expectOne(r => r.url.endsWith('q=zzz')).flush([]);
    expect(component.searchNote).toBe('none');
    component.searchQuery = 'abc';
    component.search();
    httpMock.expectOne(r => r.url.endsWith('q=abc')).flush([{ userId: 1, username: 'abc' } as any]);
    expect(component.searchNote).toBeNull();
  });

  it('keeps openRevengeCount from the friends payload (drives the red revenge icon)', () => {
    component.loadData();
    httpMock.expectOne('/api/friends').flush([
      { friendshipId: 1, userId: 7, username: 'rival', displayName: null, openRevengeCount: 3 },
      { friendshipId: 2, userId: 8, username: 'calm', displayName: null, openRevengeCount: 0 },
    ]);
    httpMock.expectOne('/api/friends/requests').flush([]);
    httpMock.expectOne('/api/friends/requests/sent').flush([]);

    expect(component.friends.find(f => f.userId === 7)?.openRevengeCount).toBe(3);
    expect(component.friends.find(f => f.userId === 8)?.openRevengeCount).toBe(0);
  });
});

describe('FriendsComponent revenge notifications (flattened subscribe)', () => {
  function setup(notifications: any[]) {
    const markSeen = jasmine.createSpy('markSeen').and.returnValue(of(null));
    TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ChallengeService, useValue: { getIncoming: () => of([]), getOutgoing: () => of([]) } },
        { provide: RevengeService, useValue: { getNotifications: () => of(notifications), markSeen } },
        { provide: SnackbarService, useValue: { info: () => {}, success: () => {} } },
      ],
    });
    TestBed.overrideComponent(FriendsComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(FriendsComponent);
    fixture.detectChanges();
    const httpMock = TestBed.inject(HttpTestingController);
    httpMock.expectOne('/api/friends').flush([]);
    httpMock.expectOne('/api/friends/requests').flush([]);
    httpMock.expectOne('/api/friends/requests/sent').flush([]);
    return { component: fixture.componentInstance, markSeen };
  }

  it('marks notifications seen when at least one is unseen', () => {
    const { component, markSeen } = setup([{ id: 1, seen: false }]);
    expect(component.revengeNotifications.length).toBe(1);
    expect(markSeen).toHaveBeenCalledTimes(1);
  });

  it('does NOT mark seen when all notifications are already seen', () => {
    const { markSeen } = setup([{ id: 1, seen: true }]);
    expect(markSeen).not.toHaveBeenCalled();
  });
});

describe('FriendsComponent reactive reload on notification arrival', () => {
  it('quietly reloads the friends list when a notification arrives (no manual refresh)', () => {
    const arrived = new Subject<void>();
    TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ChallengeService, useValue: { getIncoming: () => of([]), getOutgoing: () => of([]) } },
        { provide: RevengeService, useValue: { getNotifications: () => of([]), markSeen: () => of(null) } },
        { provide: SnackbarService, useValue: { info: () => {}, success: () => {} } },
        { provide: InAppNotificationService, useValue: { arrived$: arrived.asObservable() } },
      ],
    });
    TestBed.overrideComponent(FriendsComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(FriendsComponent);
    const component = fixture.componentInstance;
    fixture.detectChanges(); // ngOnInit → erster (nicht-stiller) Load
    const httpMock = TestBed.inject(HttpTestingController);
    httpMock.expectOne('/api/friends').flush([{ friendshipId: 1 } as any]);
    httpMock.expectOne('/api/friends/requests').flush([]);
    httpMock.expectOne('/api/friends/requests/sent').flush([]);
    expect(component.loading).toBeFalse();

    // Benachrichtigung trifft ein (z. B. Anfrage angenommen) → stiller Reload, KEIN Spinner.
    arrived.next();
    expect(component.loading).toBeFalse();
    httpMock.expectOne('/api/friends').flush([{ friendshipId: 1 }, { friendshipId: 2 } as any]);
    httpMock.expectOne('/api/friends/requests').flush([]);
    httpMock.expectOne('/api/friends/requests/sent').flush([]);
    expect(component.friends.length).toBe(2);

    httpMock.verify();
  });
});

describe('FriendsComponent pending sent requests', () => {
  function setup() {
    TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ChallengeService, useValue: { getIncoming: () => of([]), getOutgoing: () => of([]) } },
        { provide: RevengeService, useValue: { getNotifications: () => of([]), markSeen: () => of(null) } },
        { provide: SnackbarService, useValue: { info: () => {}, success: () => {} } },
      ],
    });
    TestBed.overrideComponent(FriendsComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(FriendsComponent);
    fixture.detectChanges();
    const httpMock = TestBed.inject(HttpTestingController);
    return { component: fixture.componentInstance, httpMock };
  }

  it('loads my pending sent requests on init', () => {
    const { component, httpMock } = setup();
    httpMock.expectOne('/api/friends').flush([]);
    httpMock.expectOne('/api/friends/requests').flush([]);
    httpMock.expectOne('/api/friends/requests/sent').flush([
      { friendshipId: 9, addresseeId: 2, addresseeUsername: 'taulajoe', addresseeDisplayName: null, createdAt: '2026-06-15T10:22:02Z' },
    ]);

    expect(component.sentRequests.length).toBe(1);
    expect(component.sentRequests[0].addresseeUsername).toBe('taulajoe');
    httpMock.verify();
  });

  it('withdrawRequest() DELETEs the friendship and reloads', () => {
    const { component, httpMock } = setup();
    httpMock.expectOne('/api/friends').flush([]);
    httpMock.expectOne('/api/friends/requests').flush([]);
    httpMock.expectOne('/api/friends/requests/sent').flush([
      { friendshipId: 9, addresseeId: 2, addresseeUsername: 'taulajoe', addresseeDisplayName: null, createdAt: '2026-06-15T10:22:02Z' },
    ]);

    component.withdrawRequest(9);
    const del = httpMock.expectOne('/api/friends/9');
    expect(del.request.method).toBe('DELETE');
    del.flush({});

    // Erfolg → loadData() lädt alle drei Listen neu.
    httpMock.expectOne('/api/friends').flush([]);
    httpMock.expectOne('/api/friends/requests').flush([]);
    httpMock.expectOne('/api/friends/requests/sent').flush([]);
    expect(component.sentRequests.length).toBe(0);
    httpMock.verify();
  });
});

describe('FriendsComponent Deep-Link aus der Benachrichtigung', () => {
  function setup(queryParams: Record<string, string>, requests: unknown[] = []) {
    const info = jasmine.createSpy('info');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ChallengeService, useValue: { getIncoming: () => of([]), getOutgoing: () => of([]) } },
        { provide: RevengeService, useValue: { getNotifications: () => of([]), markSeen: () => of(null) } },
        { provide: SnackbarService, useValue: { info, success: () => {} } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(queryParams) } } },
      ],
    });
    TestBed.overrideComponent(FriendsComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(FriendsComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/friends').flush([]);
    http.expectOne('/api/friends/requests').flush(requests);
    http.expectOne('/api/friends/requests/sent').flush([]);
    return { component: fixture.componentInstance, http, info };
  }

  const request = (id: number) => ({ friendshipId: id, requesterUsername: 'alice', createdAt: '2026-09-06T10:00:00Z' });

  it('öffnet den Anfragen-Tab statt der Freundesliste', () => {
    // Der eigentliche Fund: der Link zeigte auf /friends, also auf Tab 0 — die Anfrage lag auf Tab 1.
    const { component, http } = setup({ tab: 'requests', request: '42' }, [request(42)]);

    expect(component.tabIndex).toBe(1);
    expect(component.highlightRequestId).toBe(42);
    http.verify();
  });

  it('bleibt ohne Parameter auf der Freundesliste', () => {
    const { component, http } = setup({});

    expect(component.tabIndex).toBe(0);
    expect(component.highlightRequestId).toBeNull();
    http.verify();
  });

  it('sagt Bescheid, wenn die Anfrage schon beantwortet ist', () => {
    // Sonst landet man auf einem leeren Tab und weiß nicht, warum.
    const { component, http, info } = setup({ tab: 'requests', request: '42' }, []);

    expect(component.highlightRequestId).toBeNull();
    expect(info).toHaveBeenCalled();
    http.verify();
  });

  it('hebt nur die gemeinte Anfrage hervor', () => {
    const { component, http } = setup({ tab: 'requests', request: '7' }, [request(6), request(7), request(8)]);

    expect(component.highlightRequestId).toBe(7);
    http.verify();
  });

  it('versteht auch den Herausforderungen-Tab', () => {
    const { component, http } = setup({ tab: 'challenges' });

    expect(component.tabIndex).toBe(2);
    http.verify();
  });
});


describe('FriendsComponent Fehlertext in der UI-Sprache (F5-019)', () => {
  it('zeigt bei einer doppelten Anfrage den übersetzten Code statt der englischen Servermeldung', () => {
    const info = jasmine.createSpy('info');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ChallengeService, useValue: { getIncoming: () => of([]), getOutgoing: () => of([]) } },
        { provide: RevengeService, useValue: { getNotifications: () => of([]), markSeen: () => of(null) } },
        { provide: SnackbarService, useValue: { info, success: () => {} } },
      ],
    });
    TestBed.overrideComponent(FriendsComponent, { set: { template: '' } });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('de', { apiErrors: { friendship_exists: 'Ihr seid bereits befreundet, oder eine Anfrage ist schon offen.' } });
    translate.use('de');
    const fixture = TestBed.createComponent(FriendsComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/friends').flush([]);
    http.expectOne('/api/friends/requests').flush([]);
    http.expectOne('/api/friends/requests/sent').flush([]);

    fixture.componentInstance.sendRequest(5);
    http.expectOne('/api/friends/request/5').flush(
      { message: 'A friendship or request already exists.', code: 'friendship_exists' },
      { status: 409, statusText: 'Conflict' });

    expect(info).toHaveBeenCalledWith('Ihr seid bereits befreundet, oder eine Anfrage ist schon offen.');
    http.verify();
  });
});

// F5-016: Freund entfernen ist ohne Rückgängig (neue Anfrage + Annahme nötig) → erst nach Rückfrage.
describe('FriendsComponent removeFriend', () => {
  function setup(answer: boolean) {
    const confirm = { ask: jasmine.createSpy('ask').and.returnValue(of(answer)) };
    TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ChallengeService, useValue: { getIncoming: () => of([]), getOutgoing: () => of([]) } },
        { provide: RevengeService, useValue: { getNotifications: () => of([]), markSeen: () => of(null) } },
        { provide: SnackbarService, useValue: { info: () => {}, success: () => {} } },
        { provide: ConfirmService, useValue: confirm },
      ],
    });
    TestBed.overrideComponent(FriendsComponent, { set: { template: '' } });
    const fixture = TestBed.createComponent(FriendsComponent);
    fixture.detectChanges();
    const httpMock = TestBed.inject(HttpTestingController);
    httpMock.expectOne('/api/friends').flush([]);
    httpMock.expectOne('/api/friends/requests').flush([]);
    httpMock.expectOne('/api/friends/requests/sent').flush([]);
    return { component: fixture.componentInstance, httpMock, confirm };
  }
  const friend = { friendshipId: 31, userId: 7, username: 'anna', displayName: null } as any;

  it('Abbrechen: keine DELETE-Anfrage', () => {
    const { component, httpMock, confirm } = setup(false);
    component.removeFriend(friend);
    expect(confirm.ask).toHaveBeenCalledWith('friends.removeConfirm', { name: 'anna' }, { confirm: 'common.remove' });
    httpMock.expectNone(r => r.method === 'DELETE');
    httpMock.verify();
  });

  it('Bestätigen: DELETE der Freundschaft, danach neu laden', () => {
    const { component, httpMock } = setup(true);
    component.removeFriend(friend);
    const req = httpMock.expectOne(r => r.method === 'DELETE');
    expect(req.request.url).toContain('31');
    req.flush(null);
    httpMock.expectOne('/api/friends').flush([]);
    httpMock.expectOne('/api/friends/requests').flush([]);
    httpMock.expectOne('/api/friends/requests/sent').flush([]);
    httpMock.verify();
  });
});

describe('FriendsComponent Reiter (kurze Namen + Zähler-Badge)', () => {
  it('zeigt drei gestreckte Reiter mit kurzem Namen und dem Zähler als eigenes Badge', () => {
    TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ChallengeService, useValue: { getIncoming: () => of([]), getOutgoing: () => of([]) } },
        { provide: RevengeService, useValue: { getNotifications: () => of([]), markSeen: () => of(null) } },
        { provide: SnackbarService, useValue: { info: () => {}, success: () => {} } },
      ],
    });
    const fixture = TestBed.createComponent(FriendsComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/friends').flush([
      { friendshipId: 1, userId: 7, username: 'a', displayName: null, openRevengeCount: 0 },
      { friendshipId: 2, userId: 8, username: 'b', displayName: null, openRevengeCount: 0 },
    ]);
    http.expectOne('/api/friends/requests').flush([]);
    http.expectOne('/api/friends/requests/sent').flush([]);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const counts = Array.from(el.querySelectorAll('.tab-count')).map(e => e.textContent?.trim());
    expect(counts).toEqual(['2', '0', '0']);
    // Ohne Übersetzungsdateien stehen die Schlüssel da — und KEIN „(n)" mehr im Namen.
    const labels = Array.from(el.querySelectorAll('[role="tab"]')).map(e => e.textContent ?? '');
    expect(labels.length).toBe(3);
    labels.forEach(l => expect(l).not.toContain('('));
    expect(el.querySelector('.search-card .search-field')).not.toBeNull();
    http.verify();
  });
});

describe('FriendsComponent Herausforderungen (UI-Sweep 2026-10-11)', () => {
  it('„Lösen" sitzt in einem matListItemMeta-Container und die Themen sind übersetzt', () => {
    const incoming = [{
      id: 5, fromUserId: 9, fromUsername: 'eve', fromDisplayName: null, puzzleId: 77, source: 'Standard',
      rating: 1500, themes: 'kingsideAttack mateIn1', title: null, createdAt: '2026-10-01T00:00:00Z',
    }];
    TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ChallengeService, useValue: { getIncoming: () => of(incoming), getOutgoing: () => of([]) } },
        { provide: RevengeService, useValue: { getNotifications: () => of([]), markSeen: () => of(null) } },
        { provide: SnackbarService, useValue: { info: () => {}, success: () => {} } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ tab: 'challenges' }) } } },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('de', { puzzleThemes: { kingsideAttack: 'Königsangriff', mateIn1: 'Matt in 1' } });
    translate.use('de');
    const fixture = TestBed.createComponent(FriendsComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/friends').flush([]);
    http.expectOne('/api/friends/requests').flush([]);
    http.expectOne('/api/friends/requests/sent').flush([]);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const themes = el.querySelector('.themes')?.textContent ?? '';
    expect(themes).toContain('Königsangriff');
    expect(themes).toContain('Matt in 1');
    expect(themes).not.toContain('kingsideAttack');
    const btn = el.querySelector('mat-list-item button[mat-flat-button]');
    expect(btn).not.toBeNull();
    expect(btn!.classList.contains('mdc-list-item__end')).toBeFalse();
    expect(btn!.parentElement?.classList.contains('item-action')).toBeTrue();
    http.verify();
  });
});

/** UI-Sweep 2026-10-11 (d2-rk-friends-oberer-abstand): Seitenpolster 16 px, Titel ohne Standard-Oberabstand. */
describe('FriendsComponent Abstand über dem Titel', () => {
  it('nutzt 16 px Polster und h1 margin 0 0 12px', () => {
    const css = ((FriendsComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.friends-container[^{]*\{ ?padding: 16px/);
    expect(css).toMatch(/\.friends-container[^{]*> ?h1[^{]*\{ ?margin: 0 0 12px/);
  });
});

// UI-Sweep z2 (z2-rk-freunde-entfernen): „Freund entfernen" steht zuletzt im ⋮-Menü, nicht als Symbol neben Statistik/Duell.
describe('FriendsComponent Freundeszeile', () => {
  it('zeigt Statistik und Duell als Symbol, Entfernen nur im ⋮-Menü', async () => {
    TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ChallengeService, useValue: { getIncoming: () => of([]), getOutgoing: () => of([]) } },
        { provide: RevengeService, useValue: { getNotifications: () => of([]), markSeen: () => of(null) } },
        { provide: SnackbarService, useValue: { info: () => {}, success: () => {} } },
      ],
    });
    const fixture = TestBed.createComponent(FriendsComponent);
    fixture.detectChanges();
    const httpMock = TestBed.inject(HttpTestingController);
    httpMock.expectOne('/api/friends').flush([{ friendshipId: 1, userId: 7, username: 'anna', displayName: null, openRevengeCount: 0 }]);
    httpMock.expectOne('/api/friends/requests').flush([]);
    httpMock.expectOne('/api/friends/requests/sent').flush([]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const meta = el.querySelector('mat-list-item [matListItemMeta]') as HTMLElement;
    expect(meta).not.toBeNull();
    const icons = Array.from(meta.querySelectorAll(':scope > button mat-icon')).map(i => (i.childNodes[0]?.textContent ?? '').trim());   // ohne Badge-Text
    expect(icons).toEqual(['bar_chart', 'sports_martial_arts', 'more_vert']);
    (meta.querySelector('button.friend-more') as HTMLButtonElement).click();
    fixture.detectChanges();
    const del = document.querySelector('.mat-mdc-menu-panel button.delete-item') as HTMLElement;
    expect(del).not.toBeNull();
    expect(del.textContent).toContain('friends.aria.removeFriend');
    httpMock.verify();
  });
});

/** G3-006: gescheiterte Listen zeigen app-load-error statt „keine …“ — ein Ladefehler ist kein Leerzustand. */
describe('FriendsComponent Ladefehler je Liste (G3-006)', () => {
  function setup(tab: string, challenge: { getIncoming: () => unknown; getOutgoing: () => unknown }) {
    TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ChallengeService, useValue: challenge },
        { provide: RevengeService, useValue: { getNotifications: () => of([]), markSeen: () => of(null) } },
        { provide: SnackbarService, useValue: { info: () => {}, success: () => {} } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ tab }) } } },
      ],
    });
    const fixture = TestBed.createComponent(FriendsComponent);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController), el: fixture.nativeElement as HTMLElement };
  }

  it('Herausforderungen: Fehler beim Laden → app-load-error, kein „keine Herausforderungen“; Erneut lädt nach', () => {
    let fail = true;
    const incoming = jasmine.createSpy('getIncoming').and.callFake(() => fail ? throwError(() => new Error('x')) : of([]));
    const outgoing = jasmine.createSpy('getOutgoing').and.callFake(() => fail ? throwError(() => new Error('x')) : of([]));
    const { fixture, http, el } = setup('challenges', { getIncoming: incoming, getOutgoing: outgoing });
    http.expectOne('/api/friends').flush([]);
    http.expectOne('/api/friends/requests').flush([]);
    http.expectOne('/api/friends/requests/sent').flush([]);
    fixture.detectChanges();

    expect(el.querySelectorAll('app-load-error').length).toBe(2);
    expect(el.textContent).not.toContain('friends.challenges.emptyInbox');
    expect(el.textContent).not.toContain('friends.challenges.emptySent');

    fail = false;
    (el.querySelector('app-load-error button.retry') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.textContent).toContain('friends.challenges.emptyInbox');
    http.verify();
  });

  it('gesendete Anfragen: Fehler beim Laden → app-load-error statt „keine gesendeten Anfragen“', () => {
    const { fixture, http, el } = setup('requests', { getIncoming: () => of([]), getOutgoing: () => of([]) });
    http.expectOne('/api/friends').flush([]);
    http.expectOne('/api/friends/requests').flush([]);
    http.expectOne('/api/friends/requests/sent').flush('x', { status: 500, statusText: 'x' });
    fixture.detectChanges();

    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.textContent).not.toContain('friends.requests.emptySent');
    http.verify();
  });
});

/** Design-Runde d15: Suchtreffer und Duelle am Handy vollständig, Trennpunkte statt „|“, Text ohne Einzug. */
describe('FriendsComponent d15 (Suchtreffer, Duelle)', () => {
  let host: HTMLElement;
  afterEach(() => host?.remove());

  function render(tab: string, data: { incoming?: unknown[]; outgoing?: unknown[]; revenge?: unknown[]; hits?: unknown[] }) {
    TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: ChallengeService, useValue: { getIncoming: () => of(data.incoming ?? []), getOutgoing: () => of(data.outgoing ?? []) } },
        { provide: RevengeService, useValue: { getNotifications: () => of(data.revenge ?? []), markSeen: () => of(null) } },
        { provide: SnackbarService, useValue: { info: () => {}, success: () => {} } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ tab }) } } },
      ],
    });
    TestBed.inject(TranslateService).setTranslation('en', { friends: {
      challenges: { fromLine: '{{name}} hat dir ein Puzzle geschickt (Wertung {{rating}})', solve: 'Lösen',
        statusSolved: 'gelöst in {{time}} s', statusFailed: 'gescheitert', statusPending: 'offen' },
      revengeNotifications: { solved: '{{name}} hat das Puzzle gelöst, an dem du gescheitert bist (Wertung {{rating}})',
        failed: '{{name}} ist auch an dem Puzzle gescheitert, das du nicht lösen konntest (Wertung {{rating}})' },
    } });
    const fixture = TestBed.createComponent(FriendsComponent);
    host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = '390px';
    document.body.appendChild(host);
    fixture.detectChanges();
    fixture.componentInstance.searchResults = (data.hits ?? []) as never;
    fixture.detectChanges();
    return fixture;
  }
  const bottom = (e: Element) => e.getBoundingClientRect().bottom;
  const top = (e: Element) => e.getBoundingClientRect().top;
  /** Unterkante der Schrift (Range), nicht des Kastens — Materials Grundlinien-Stützen ragen aus ihm heraus. */
  const text = (e: Element) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };

  it('Suchtreffer: je Konto eine Angabe in .rh-dots, alles in der Zeile sichtbar, kein „|“', () => {
    const hit = { username: 'mustername', displayName: 'Muster', chessComUsername: 'mustername_chesscom', lichessUsername: 'mustername_lichess', fideId: '1600000' };
    const fixture = render('friends', { hits: [{ ...hit, userId: 1 }, { ...hit, userId: 2 }] });
    expect(fixture.componentInstance.getChessIdentities(hit as never))
      .toEqual(['chess.com: mustername_chesscom', 'Lichess: mustername_lichess', 'FIDE: 1600000']);
    const [a, b] = Array.from(host.querySelectorAll('mat-list-item'));
    const line = a.querySelector('.chess-identities') as HTMLElement;
    expect(line.textContent).not.toContain('|');
    const ids = Array.from(line.querySelectorAll('.rh-dots > *'));
    expect(ids.length).toBe(3);
    expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
    ids.forEach(i => expect(bottom(i)).toBeLessThanOrEqual(bottom(a)));
    expect(top(ids[0]) - top(line)).withContext('keine leere Zeile davor').toBeLessThan(4);
    expect(top(b)).toBeGreaterThanOrEqual(bottom(a) - 1);
  });

  it('Suchtreffer: Anfrage-Knopf nur bei Fremden, sonst der Stand (befreundet, wartet, annehmen)', () => {
    const hits = [1, 2, 3, 4].map(userId => ({ userId, username: 'u' + userId, displayName: null }));
    const fixture = render('friends', { hits });
    const c = fixture.componentInstance;
    c.friends = [{ friendshipId: 11, userId: 1, username: 'u1' }] as never;
    c.sentRequests = [{ friendshipId: 12, addresseeId: 2, addresseeUsername: 'u2' }] as never;
    c.requests = [{ friendshipId: 13, requesterId: 3, requesterUsername: 'u3' }] as never;
    const accept = spyOn(c, 'acceptRequest');
    fixture.detectChanges();
    const rows = Array.from(host.querySelectorAll('mat-card mat-list-item'));
    expect(rows.map(r => r.querySelector('button mat-icon')?.textContent?.trim() ?? r.querySelector('.relation')?.textContent?.trim()))
      .toEqual(['friends.alreadyFriends', 'friends.requests.awaiting', 'check', 'person_add']);
    (rows[2].querySelector('button') as HTMLButtonElement).click();
    expect(accept).toHaveBeenCalledOnceWith(13);
  });

  it('Suchtreffer ohne Konten: keine Kontozeile', () => {
    render('friends', { hits: [{ userId: 1, username: 'mustername', displayName: null }] });
    expect(host.querySelector('.chess-identities')).toBeNull();
  });

  it('Duelle: langer Titel bricht um, die Nebenzeile steht darunter; Texte beginnen ohne Leerzeichen', () => {
    const duel = { id: 1, puzzleId: 7, rating: 1545, themes: 'fork', createdAt: '2026-10-01T00:00:00Z', fromUsername: 'mustername', toUsername: 'mustername' };
    const note = { avengerUsername: 'mustername', rating: 1545, puzzleId: 77, createdAt: '2026-10-01T00:00:00Z' };
    render('challenges', {
      incoming: [{ ...duel, title: 'Übung 12' }],
      outgoing: ['Solved', 'Failed', 'Pending'].map((status, id) => ({ ...duel, id, status, timeSpentSeconds: 12 })),
      revenge: [{ ...note, id: 1, solved: true, seen: false }, { ...note, id: 2, solved: false, seen: true }],
    });
    const items = Array.from(host.querySelectorAll('mat-list-item'));
    expect(items.length).toBe(6);
    for (const item of items) {
      const title = item.querySelector('.mdc-list-item__primary-text') as HTMLElement;
      const line = item.querySelector('.mat-mdc-list-item-line') as HTMLElement;
      const what = title.textContent!;
      expect(title.scrollWidth).withContext(what).toBeLessThanOrEqual(title.clientWidth);
      expect(text(line).top).withContext('Nebenzeile unter dem Titel: ' + what).toBeGreaterThanOrEqual(text(title).bottom - 3);
      expect(text(line).bottom).withContext('in der Zeile: ' + what).toBeLessThanOrEqual(bottom(item));
      for (const e of [title, line]) expect(e.textContent).not.toMatch(/^\s/);
    }
    expect(text(items[0].querySelector('.mdc-list-item__primary-text')!).height).withContext('zweizeilig').toBeGreaterThan(30);
    // d16: Stand als Symbol (kein Emoji), das an der linken Kante des Titels beginnt.
    const states = Array.from(host.querySelectorAll('.status .st'));
    expect(states.map(s => s.querySelector('mat-icon[aria-hidden="true"]')!.textContent!.trim())).toEqual(['check_circle', 'cancel', 'hourglass_empty']);
    expect(host.textContent).not.toMatch(/[⏳✓✗]/);
    for (const s of states) {
      const title = s.closest('mat-list-item')!.querySelector('.mdc-list-item__primary-text')!;
      expect(Math.abs(s.querySelector('mat-icon')!.getBoundingClientRect().left - text(title).left)).toBeLessThan(1.5);
    }
  });

  it('d16: gesendete Anfragen mit Symbol statt Sanduhr-Emoji', () => {
    const fixture = render('requests', {});
    fixture.componentInstance.sentRequests = [{ friendshipId: 12, addresseeId: 2, addresseeUsername: 'u2', createdAt: '2026-10-01T00:00:00Z' }] as never;
    fixture.detectChanges();
    expect(host.querySelector('.st mat-icon')!.textContent!.trim()).toBe('hourglass_empty');
    expect(host.textContent).not.toContain('⏳');
  });

  it('d16: Abstand zwischen Suchergebnissen und Reitern ≥ 16 px', () => {
    render('friends', { hits: [{ userId: 1, username: 'mustername', displayName: null }] });
    expect(top(host.querySelector('.friends-tabs')!) - bottom(host.querySelector('.results-card')!)).toBeGreaterThanOrEqual(16);
  });

  it('Revanche-Meldung: Auge statt „extern öffnen“, Ziel in der App, beschriftet', () => {
    render('challenges', { revenge: [{ id: 1, avengerUsername: 'mustername', rating: 1545, puzzleId: 77, solved: true, seen: true, createdAt: '2026-10-01T00:00:00Z' }] });
    const btn = host.querySelector('mat-list-item button[mat-icon-button]') as HTMLElement;
    expect(btn.textContent!.trim()).toBe('visibility');
    expect(btn.getAttribute('aria-label')).toBe('common.openPuzzle');
    const go = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    btn.click();
    expect(String(go.calls.mostRecent().args[0])).toBe('/puzzles/77');
  });

  for (const dark of [false, true]) {
    it(`Nebenzeilen ≥ 4,5:1 (${dark ? 'dunkel' : 'hell'})`, () => {
      const was = setDarkTheme(dark);
      const done = mountWithComponentStyles(FriendsComponent,
        '<p class="chess-identities p">x</p><p class="themes p">x</p><div class="unseen"><p class="when p">x</p></div>',
        'var(--mat-sys-surface-container-low)');
      try {
        document.querySelectorAll('.p').forEach(e => expect(textContrast(e)).withContext(e.className).toBeGreaterThanOrEqual(4.5));
      } finally { done(); setDarkTheme(was); }
    });
  }
});
