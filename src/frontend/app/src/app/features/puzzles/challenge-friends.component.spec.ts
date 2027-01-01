import { SnackbarService } from '../../core/snackbar.service';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { ChallengeFriendsComponent } from './challenge-friends.component';
import { Friend } from '../../core/models';

describe('ChallengeFriendsComponent', () => {
  let httpMock: HttpTestingController;

  const PENDING_URL = '/api/challenges/outgoing/pending-counts';

  function create(source: 'standard' | 'book' = 'standard') {
    const fixture = TestBed.createComponent(ChallengeFriendsComponent);
    fixture.componentInstance.puzzleId = 42;
    fixture.componentInstance.source = source;
    return fixture;
  }

  const friends: Friend[] = [
    { friendshipId: 1, userId: 7, username: 'a', displayName: null, chessComUsername: null, lichessUsername: null, fideId: null, chessResultsId: null },
    { friendshipId: 2, userId: 8, username: 'b', displayName: null, chessComUsername: null, lichessUsername: null, fideId: null, chessResultsId: null },
  ];

  /** loadFriends() feuert zwei Requests: Freundesliste + Offene-Challenges-Zähler. Beide beantworten. */
  function flushLoad(counts: Record<number, number> = {}) {
    httpMock.expectOne('/api/friends').flush(friends);
    httpMock.expectOne(PENDING_URL).flush(counts);
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [ChallengeFriendsComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations()],
    });
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('loads friends lazily only once', () => {
    const c = create().componentInstance;
    c.loadFriends();
    flushLoad();
    c.loadFriends(); // zweiter Aufruf darf keinen weiteren Request feuern
    httpMock.expectNone('/api/friends');
    httpMock.expectNone(PENDING_URL);
    expect(c.friends.length).toBe(2);
  });

  it('toggleAll selects and clears all friends', () => {
    const c = create().componentInstance;
    c.loadFriends();
    flushLoad();

    c.toggleAll(true);
    expect(c.selected.size).toBe(2);
    expect(c.allSelected).toBeTrue();

    c.toggleAll(false);
    expect(c.selected.size).toBe(0);
  });

  it('someSelected is true for a partial selection', () => {
    const c = create().componentInstance;
    c.loadFriends();
    flushLoad();

    c.toggle(7, true);
    expect(c.someSelected).toBeTrue();
    expect(c.allSelected).toBeFalse();
  });

  it('loads the per-friend count of my still-open challenges', () => {
    const c = create().componentInstance;
    c.loadFriends();
    httpMock.expectOne('/api/friends').flush(friends);
    httpMock.expectOne(PENDING_URL).flush({ 7: 3 });

    expect(c.pendingCounts[7]).toBe(3);
    expect(c.pendingCounts[8]).toBeUndefined(); // kein offener Rückstand → keine Klammer
  });

  it('send() posts the selected ids with the given source and refreshes the counts', () => {
    const c = create('book').componentInstance;
    c.loadFriends();
    flushLoad({ 7: 1 });

    c.toggle(7, true);
    c.toggle(8, true);
    c.send();

    const req = httpMock.expectOne('/api/challenges');
    expect(req.request.body).toEqual({ toUserIds: [7, 8], puzzleId: 42, source: 'book' });
    req.flush({ sent: 2, skipped: [] });

    // Nach dem Senden werden die Zähler neu geladen (die frisch verschickten sind nun offen).
    httpMock.expectOne(PENDING_URL).flush({ 7: 2, 8: 1 });
    expect(c.pendingCounts[8]).toBe(1);

    expect(c.selected.size).toBe(0);
    expect(c.sending).toBeFalse();
  });

  it('onMenuOpened emits opened (so the host can stop auto-advance) and loads friends', () => {
    const c = create().componentInstance;
    let emitted = false;
    c.opened.subscribe(() => emitted = true);
    c.onMenuOpened();
    flushLoad();
    expect(emitted).toBeTrue();
  });

  // Delta-Review 2026-11-09, F1-008: Fehlertext über apiErrorText (Code → apiErrors.<code>, sonst Ersatzschlüssel).
  it('send() scheitert ohne Text → Ersatzschlüssel in der Snackbar', () => {
    const c = create().componentInstance;
    const info = spyOn(TestBed.inject(SnackbarService), 'info');
    c.loadFriends();
    flushLoad();
    c.toggle(7, true);
    c.send();
    httpMock.expectOne('/api/challenges').flush(null, { status: 500, statusText: 'err' });
    expect(info).toHaveBeenCalledWith('puzzles.challenge.error');
    expect(c.sending).toBeFalse();
  });

  it('send() does nothing without a selection', () => {
    const c = create().componentInstance;
    c.send();
    httpMock.expectNone('/api/challenges');
  });
  /** b1-rk-puzzle-teilen-eigene-zeile: in einer schmalen Aktionsleiste (Container „pab“) nur das Symbol. */
  function inBar(width: number) {
    const fixture = create();
    fixture.detectChanges();
    const bar = document.createElement('div');
    bar.style.container = 'pab / inline-size';
    bar.style.width = `${width}px`;
    bar.appendChild(fixture.nativeElement);
    document.body.appendChild(bar);
    const btn = (fixture.nativeElement as HTMLElement).querySelector('.challenge-btn') as HTMLElement;
    const label = btn.querySelector('.challenge-label') as HTMLElement;
    return { btn, label, done: () => bar.remove() };
  }

  it('zeigt in einer schmalen Leiste (< 420 px) nur das Symbol, benannt per aria-label', () => {
    const { btn, label, done } = inBar(396);
    try {
      expect(getComputedStyle(label).display).toBe('none');
      expect(btn.getAttribute('aria-label')).toBe('puzzles.actions.challengeFriend');
      expect(btn.getBoundingClientRect().width).toBeLessThan(64);
    } finally { done(); }
  });

  // d16-rk-eink2-teilen-zeile-umbruch: bei 480 px Fensterbreite ist die Leiste innen rund 440 px breit, mit Beschriftung brauchte sie 470 px.
  it('zeigt am Tablet mit UI-Größe 200 % (Leiste 440 px) nur das Symbol', () => {
    const { label, done } = inBar(440);
    try { expect(getComputedStyle(label).display).toBe('none'); } finally { done(); }
  });

  it('zeigt in einer breiten Leiste die Beschriftung', () => {
    const { label, done } = inBar(640);
    try {
      expect(getComputedStyle(label).display).not.toBe('none');
      expect(label.textContent!.trim()).toBe('puzzles.actions.challengeFriend');
    } finally { done(); }
  });
});
