import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpInterceptorFn, HttpResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { of } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { atWindowWidth } from '@rh/testing/window-width';
import { BreakpointObserver } from '@angular/cdk/layout';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '@rh/core/auth.service';
import { SnackbarService } from '@rh/core/snackbar.service';
import { TournamentHistoryComponent } from './tournament-history.component';
import { HistoryFriend, PlayerBroadcast, PlayerBroadcasts, PlayerHistory, PlayerHistoryEntry, TrackedPlayer } from './tournament-history.model';

/**
 * Lichess-Übertragungen (1.068.0) laufen als eigener Abruf neben dem Verlauf. Die bestehenden Specs zählen ihre Anfragen genau
 * (`http.verify()`) — deshalb beantwortet ein Interceptor die Übertragungs-Abrufe selbst, mit {@link broadcastReply}.
 */
let broadcastReply: (url: string) => PlayerBroadcasts = () => ({ fideId: null, pending: false, items: [] });
const broadcastUrls: string[] = [];
const broadcastStub: HttpInterceptorFn = (req, next) => {
  if (!req.url.endsWith('/broadcasts')) return next(req);
  broadcastUrls.push(req.urlWithParams);
  return of(new HttpResponse({ status: 200, body: broadcastReply(req.urlWithParams) }));
};

function broadcast(over: Partial<PlayerBroadcast> = {}): PlayerBroadcast {
  return {
    tourId: 'qfkdt8mn', tourName: 'FIDE World Chess Championship 2026', roundId: 'b0ACq4LF', roundName: 'Game 6',
    startDate: '2026-11-24', endDate: '2026-12-11', live: true, roundOngoing: true, points: 3, gamesPlayed: 5, rank: 1,
    playerCount: 2, rating: 2782, chessResultsIds: [], url: 'https://lichess.org/broadcast/-/qfkdt8mn', ...over,
  };
}

function tracked(over: Partial<TrackedPlayer> = {}): TrackedPlayer {
  return {
    id: 3, displayName: 'Oberschmid, Patrik', exact: true, lastName: 'Oberschmid',
    firstName: 'Patrik', fideId: '1693034', chessResultsId: null, ...over,
  };
}

function played(over: Partial<PlayerHistoryEntry> = {}): PlayerHistoryEntry {
  return {
    chessResultsId: '1107064', name: 'Schach Tirol Open 2025', endDate: '2025-08-30',
    rank: 56, playerCount: 56, rounds: 9, points: 1.5, performanceRating: 1740,
    ratingChange: -51.6, ratingBefore: 1923, hasResult: true, cardFetched: true,
    speed: 'standard', gamesPlayed: null, ...over,
  };
}

function history(over: Partial<PlayerHistory> = {}): PlayerHistory {
  return { userId: 1, displayName: 'Ich', status: 'ok', entries: [played()], pending: 0, ...over };
}

/**
 * Der Turnierverlauf. Zwei Dinge sind hier wesentlich und deshalb einzeln geprueft: die Ansicht
 * laedt sich selbst nach, solange Ergebnisse fehlen (der Server holt sie einzeln im Hintergrund),
 * und der eigene Verlauf ist bei jeder Auswahl dabei — „nur Freunde" waere eine Ansicht, in der
 * man sich selbst sucht.
 */
/**
 * Viewport des Test-Dokuments (das Karma-iframe) auf eine feste Breite stellen und danach
 * zuruecksetzen. Media-Queries messen den VIEWPORT, nicht den Host — ein Test, der ein
 * Desktop-Raster prueft, ohne die Breite festzulegen, haengt davon ab, wie breit Karma sein
 * Fenster gerade oeffnet: lokal 800 px (Desktop-Raster), in der CI schmaler (Handy-Raster) —
 * genau so ist die Pruefung der Textzelle dort umgefallen. Ohne iframe (Karma-Debug-Seite im
 * Hauptfenster) wird ehrlich ausgesetzt statt gegen eine Zufallsbreite zu messen.
 */
async function withViewport(width: number, run: () => void | Promise<void>): Promise<void> {
  const frame = window.frameElement as HTMLElement | null;
  if (!frame) { pending('Karma laeuft nicht im iframe — der Viewport laesst sich nicht verstellen'); return; }
  const prev = frame.style.width;
  frame.style.width = `${width}px`;
  await new Promise<void>(r => requestAnimationFrame(() => r()));
  try { await run(); } finally { frame.style.width = prev; }
}

describe('TournamentHistoryComponent', () => {
  let fixture: ComponentFixture<TournamentHistoryComponent>;
  let component: TournamentHistoryComponent;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.removeItem(TournamentHistoryComponent.ViewKey);
    broadcastReply = () => ({ fideId: null, pending: false, items: [] });
    broadcastUrls.length = 0;
  });
  afterEach(() => {
    localStorage.removeItem(TournamentHistoryComponent.ViewKey);
    TestBed.resetTestingModule();
  });

  /**
   * Die Seite aufbauen — OHNE eine Annahme darueber, welcher Reiter zuerst laedt. Der gemerkte
   * Reiter kann ein Konto ODER ein verfolgter Spieler sein, und die beiden gehen an
   * verschiedene Adressen.
   */
  let handset = false;
  async function mount() {
    await TestBed.configureTestingModule({
      imports: [TournamentHistoryComponent],
      providers: [
        provideHttpClient(withInterceptors([broadcastStub])), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: BreakpointObserver, useValue: { observe: () => of({ matches: handset, breakpoints: {} }), isMatched: () => handset } },
      ],
    }).compileComponents();

    // Die Auswahl haengt an der eigenen Kennung — ohne angemeldetes Konto gaebe es keine.
    const auth = TestBed.inject(AuthService);
    spyOnProperty(auth, 'currentUser', 'get').and.returnValue({
      token: 't', username: 'ich', userId: 1, isAdmin: false,
    });

    fixture = TestBed.createComponent(TournamentHistoryComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  }

  async function setup(friends: HistoryFriend[] = [], following: TrackedPlayer[] = []) {
    await mount();

    // Der EIGENE Verlauf laeuft sofort los; Freundesliste und Verfolgt-Liste fuellen daneben
    // die Reiter.
    const own = http.expectOne(r => r.url === '/api/tournament-history');
    http.expectOne('/api/tournament-history/friends').flush(friends);
    http.expectOne('/api/tournament-history/tracked').flush(following);
    return own;
  }

  // Codereview F6-021: die Beschriftung des eigenen Reiters kommt per instant() aus einem computed und blieb damals beim
  // Sprachwechsel in der alten Sprache stehen. Seit ngx-translate 18 hält der Übersetzer Sprache und Texte in Signals,
  // instant() im computed läuft also mit — diese Spec hält das fest (rot, falls das computed wieder hängen bleibt).
  it('Reiter „Ich“ folgt dem Sprachwechsel (F6-021)', async () => {
    const req = await setup();
    req.flush([history()]);
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', { turnier: { history: { onlyMe: 'Only me' } } }, true);
    translate.setTranslation('de', { turnier: { history: { onlyMe: 'Nur ich' } } }, true);

    translate.use('en');
    expect(component.tabs()[0].label).toBe('Only me');
    translate.use('de');
    expect(component.tabs()[0].label).toBe('Nur ich');
    translate.use('en');
    expect(component.tabs()[0].label).toBe('Only me');
  });

  it('lädt zuerst nur den eigenen Verlauf', async () => {
    const req = await setup();

    expect(req.request.params.get('userIds')).toBe('1');
    req.flush([history()]);
    expect(component.current()).not.toBeNull();
    expect(component.loading()).toBeFalse();
    http.verify();
  });

  /** Mit Wiederholen-Knopf (common.retry): in der installierten PWA gibt es keinen Neuladen-Knopf (UX-074). */
  it('bietet bei einem Ladefehler einen Wiederholen-Knopf an und lädt denselben Reiter neu', async () => {
    const req = await setup();
    req.flush('kaputt', { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();

    expect(component.failed()).toBeTrue();
    const warn = (fixture.nativeElement as HTMLElement).querySelector('.hint.warn');
    expect(warn?.textContent).toContain('turnier.history.loadError');
    expect(warn?.querySelector('app-load-error .cause')?.textContent).toContain('common.loadCause.status');
    const retry = warn!.querySelector<HTMLButtonElement>('button');
    expect(retry).withContext('Wiederholen-Knopf fehlt').toBeTruthy();
    expect(retry!.textContent).toContain('common.retry');

    retry!.click();
    const again = http.expectOne(r => r.url === '/api/tournament-history');
    expect(again.request.params.get('userIds')).toBe('1');
    again.flush([history()]);
    fixture.detectChanges();

    expect(component.failed()).toBeFalse();
    expect(component.current()).not.toBeNull();
    http.verify();
  });

  it('leerer Verlauf: Leer-Text, kein Fehlerblock (UX-040)', async () => {
    const req = await setup();
    req.flush([history({ entries: [] })]);
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;
    expect(page.textContent).toContain('turnier.history.empty');
    expect(page.querySelector('app-load-error')).toBeNull();
    http.verify();
  });

  /** Ein Reiter je Konto: ich zuerst, danach die Freunde — auch die ohne Namen im Profil. */
  it('legt für jedes Konto einen Reiter an', async () => {
    const req = await setup([
      { userId: 7, displayName: 'A', exact: true, hasName: true, entries: 1 },
      { userId: 8, displayName: 'B', exact: false, hasName: false, entries: 0 },
    ]);
    req.flush([history()]);

    expect(component.tabs().map(t => [t.key, t.enabled])).toEqual([['u:1', true], ['u:7', true], ['u:8', false]]);
    expect(component.activeIndex()).toBe(0);
  });

  /**
   * Ein Reiter = EIN Abruf. „Alle Freunde auf einmal" hiesse, fuer jedes Konto eine Trefferliste
   * bei chess-results zu holen — auch fuer die, die niemand ansieht.
   */
  it('lädt beim Reiterwechsel genau das eine Konto', async () => {
    const first = await setup([{ userId: 7, displayName: 'Freund', exact: true, hasName: true, entries: 1 }]);
    first.flush([history()]);

    component.onTabChange(1);

    const req = http.expectOne(r => r.url === '/api/tournament-history');
    expect(req.request.params.get('userIds')).toBe('7');
    req.flush([history({ userId: 7, displayName: 'Freund' })]);
    expect(component.current()?.userId).toBe(7);
    http.verify();
  });

  /** Ein schon geoeffneter Reiter steht beim Zurueckwechseln sofort wieder da. */
  it('behält geladene Reiter im Zwischenspeicher', async () => {
    const first = await setup([{ userId: 7, displayName: 'Freund', exact: true, hasName: true, entries: 1 }]);
    first.flush([history()]);

    component.onTabChange(1);
    http.expectOne(r => r.url === '/api/tournament-history')
      .flush([history({ userId: 7, displayName: 'Freund' })]);

    component.onTabChange(0);
    // Die Tabelle steht sofort — der Abruf laeuft nur zum Auffrischen daneben.
    expect(component.current()?.userId).toBe(1);
    expect(component.loading()).toBeFalse();
    http.expectOne(r => r.url === '/api/tournament-history').flush([history()]);
  });

  /**
   * Der Server holt die Ergebnisse einzeln im Hintergrund. Ohne Nachfragen saehe man eine halbe
   * Tabelle und hielte sie fuer endgueltig.
   */
  // F4-012: Uhr gestellt statt echter 4,2-s-Wartezeiten.
  it('fragt nach, solange Ergebnisse fehlen', async () => {
    const req = await setup();
    jasmine.clock().install();
    try {
      req.flush([history({ pending: 3 })]);
      expect(component.pending()).toBe(3);

      // Der Poll laeuft entprellt — nach 4 s muss eine zweite Anfrage vorliegen.
      jasmine.clock().tick(4000);
      http.expectOne(r => r.url === '/api/tournament-history').flush([history({ pending: 0 })]);

      expect(component.pending()).toBe(0);
      http.verify();
    } finally { jasmine.clock().uninstall(); }
  });

  it('fragt nicht nach, wenn alles da ist', async () => {
    const req = await setup();
    jasmine.clock().install();
    try {
      req.flush([history({ pending: 0 })]);
      jasmine.clock().tick(4000);
      http.verify();   // keine zweite Anfrage
    } finally { jasmine.clock().uninstall(); }
  });

  /** Codereview F4-012: der Deckel galt für alle Reiter zusammen und endete still. */
  it('Nachfrage-Zähler je Reiter; nach dem Deckel sagt die Kopfzeile, dass nicht mehr nachgefragt wird', async () => {
    const first = await setup([{ userId: 7, displayName: 'Freund', exact: true, hasName: true, entries: 1 }]);
    jasmine.clock().install();
    try {
      first.flush([history({ pending: 3 })]);
      for (let i = 0; i < 15; i++) {
        jasmine.clock().tick(4000);
        http.expectOne(r => r.url === '/api/tournament-history').flush([history({ pending: 3 })]);
      }
      jasmine.clock().tick(4000);
      http.expectNone(r => r.url === '/api/tournament-history');
      expect(component.pollStopped()).toBeTrue();
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).querySelector('.pending-stopped')?.textContent)
        .toContain('turnier.history.pendingStopped');

      component.onTabChange(1);                                      // anderer Reiter, auch dort fehlt noch etwas
      http.expectOne(r => r.url === '/api/tournament-history').flush([history({ userId: 7, displayName: 'Freund', pending: 2 })]);
      expect(component.pollStopped()).toBeFalse();
      jasmine.clock().tick(4000);
      http.expectOne(r => r.url === '/api/tournament-history').flush([history({ userId: 7, displayName: 'Freund', pending: 0 })]);
      http.verify();
    } finally { jasmine.clock().uninstall(); }
  });

  it('eine gescheiterte Nachfrage endet nicht still', async () => {
    const req = await setup();
    jasmine.clock().install();
    try {
      req.flush([history({ pending: 2 })]);
      jasmine.clock().tick(4000);
      http.expectOne(r => r.url === '/api/tournament-history').flush('x', { status: 503, statusText: 'down' });
      expect(component.pollStopped()).toBeTrue();
    } finally { jasmine.clock().uninstall(); }
  });

  /**
   * Ein Grund ist besser als eine leere Tabelle: „trage deinen Namen ein" ist eine
   * Handlungsanweisung, „keine Turniere" waere eine Falschaussage.
   */
  /** Codereview UX-079: „Fuege auf RookHub Freunde hinzu" stand als reiner Text da, ohne Weg dorthin. */
  it('verlinkt den Freunde-Hinweis nach RookHub', async () => {
    const req = await setup();
    req.flush([history()]);
    fixture.detectChanges();

    const link = (fixture.nativeElement as HTMLElement).querySelector('.hint trn-rookhub-link');
    expect(link).withContext('Link im Freunde-Hinweis').not.toBeNull();
    expect(link!.getAttribute('path')).toBe('friends');
  });

  it('nennt den Grund, wenn der Nachname fehlt', async () => {
    const req = await setup();
    req.flush([history({ status: 'noName', entries: [] })]);
    fixture.detectChanges();

    const box = fixture.nativeElement.querySelector('.no-name') as HTMLElement;
    expect(box.textContent).toContain('turnier.history.noName');
    // UI-Sweep t-history-card: Hauptknopf mit klarem Ziel statt „Profil".
    const link = box.querySelector('a')!;
    expect(link.textContent!.trim()).toBe('turnier.history.noNameAction');
    expect(link.classList).toContain('mat-mdc-unelevated-button');
    expect(link.getAttribute('href')).toBe('/profile');
  });

  /**
   * Kuenftige und gespielte Turniere sind verschiedene Arten von Zeile — „Platz 56 von 56" und
   * „noch nicht gespielt" gehoeren nicht in dieselbe Tabelle.
   */
  it('trennt kommende von gespielten Turnieren', async () => {
    const req = await setup();
    const future = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
    req.flush([history({
      entries: [
        played(),
        played({ chessResultsId: '2', name: 'Liga', endDate: future, rank: null, hasResult: false }),
      ],
    })]);

    const h = component.current()!;
    expect(component.past(h).map(e => e.chessResultsId)).toEqual(['1107064']);
    expect(component.upcoming(h).map(e => e.chessResultsId)).toEqual(['2']);
  });

  /**
   * Ein noch nicht beendetes Turnier MIT Ergebnis auf der Karte laeuft gerade — es steht mit
   * Zwischenstand unter „Laeuft gerade", nicht punktlos unter „Kommt noch".
   */
  it('zeigt laufende Turniere mit Zwischenstand getrennt von den kommenden', async () => {
    const req = await setup();
    const future = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
    req.flush([history({
      entries: [
        played({ chessResultsId: '1469895', name: 'Olympiade', endDate: future, points: 3, gamesPlayed: 4 }),
        played({ chessResultsId: '2', name: 'Open', endDate: future, rank: null, hasResult: false }),
      ],
    })]);
    fixture.detectChanges();

    const h = component.current()!;
    expect(component.running(h).map(e => e.chessResultsId)).toEqual(['1469895']);
    expect(component.upcoming(h).map(e => e.chessResultsId)).toEqual(['2']);
    expect(component.past(h)).toEqual([]);

    const running = fixture.nativeElement.querySelector('.row.running') as HTMLElement;
    expect(running.querySelector('.pts')?.textContent?.replace(/\s/g, '')).toBe('3/4');
  });

  /**
   * „3" allein sagt nicht, ob das aus drei oder aus neun Partien kam. Die Partienzahl steht auf
   * der Spielerkarte und ist NICHT die Rundenzahl des Turniers — in einer Liga wird ein Spieler
   * an einem Teil der Termine aufgestellt.
   */
  it('schreibt die Punkte als Anteil an den gespielten Partien', async () => {
    const req = await setup();
    req.flush([history({ entries: [played({ points: 2, gamesPlayed: 5 })] })]);
    fixture.detectChanges();

    const zelle = fixture.nativeElement.querySelector('.rows .row .row-num');
    expect(zelle.textContent.replace(/\s/g, '')).toBe('2/5');
  });

  it('schreibt Punkte und Elo-Änderung mit dem Dezimalzeichen der Sprache und echtem Minus', async () => {
    const req = await setup();
    TestBed.inject(TranslateService).use('de');
    req.flush([history({ entries: [
      played({ chessResultsId: '1', points: 1.5, gamesPlayed: 3, ratingChange: -28.4 }),
      played({ chessResultsId: '2', points: 2, gamesPlayed: 3, ratingChange: 0 }),
      played({ chessResultsId: '3', points: 3, gamesPlayed: 3, ratingChange: 12 }),
    ] })]);
    fixture.detectChanges();
    const texts = (sel: string) => [...fixture.nativeElement.querySelectorAll(sel)].map((e: Element) => e.textContent!.trim());
    expect(texts('.row-num.pts')).toEqual(['1,5/3', '2/3', '3/3']);
    expect(texts('.row-num.change')).toEqual(['−28,4', '±0,0', '+12,0']);
  });

  it('zeigt in den Tabellen keine senkrechte Rollleiste', async () => {
    const req = await setup();
    req.flush([history({ entries: [played()] })]);
    fixture.detectChanges();
    const scroll = getComputedStyle(fixture.nativeElement.querySelector('.rows-scroll'));
    expect(scroll.overflowX).toBe('auto');
    expect(scroll.overflowY).toBe('hidden');
  });

  it('laesst den Nenner weg, solange die Partienzahl fehlt', async () => {
    // Erfundene Nenner sind schlimmer als eine blanke Punktzahl.
    const req = await setup();
    req.flush([history({ entries: [played({ points: 2, gamesPlayed: null })] })]);
    fixture.detectChanges();

    const zelle = fixture.nativeElement.querySelector('.rows .row .row-num');
    expect(zelle.textContent.replace(/\s/g, '')).toBe('2');
  });

  /**
   * Ein Verlauf ohne Summe laesst einen selbst zusammenzaehlen — und genau darum sieht man ihn
   * an. Gezaehlt werden nur die Turniere MIT Ergebnis.
   */
  it('mittelt die Performance JE Bedenkzeit-Klasse', async () => {
    const req = await setup();
    req.flush([history({
      entries: [
        played({ performanceRating: 1740, speed: 'standard' }),
        played({ chessResultsId: '2', performanceRating: 1860, speed: 'standard' }),
        played({ chessResultsId: '3', performanceRating: 1600, speed: 'blitz' }),
        played({ chessResultsId: '4', hasResult: false, points: null, performanceRating: null }),
      ],
    })]);

    const summary = component.summary(component.current()!);
    expect(summary.played).toBe(3);
    // Turnierschach und Blitz getrennt — 1900 im Blitz ist nicht 1900 im Turnierschach.
    expect(summary.speeds.map(s => [s.speed, s.played, s.performance]))
      .toEqual([['standard', 2, 1800], ['blitz', 1, 1600]]);
  });

  /**
   * Der Filter greift UEBERALL gleich — Liste, Jahresgruppen und Summen. Eine Zeile, die eine
   * andere Menge zusammenfasst als die Tabelle darunter, waere schlimmer als kein Filter.
   */
  it('schränkt Liste UND Auswertung auf die gewählte Bedenkzeit ein', async () => {
    const req = await setup();
    req.flush([history({
      entries: [
        played({ chessResultsId: '1', speed: 'blitz', performanceRating: 1600, endDate: '2025-01-06' }),
        played({ chessResultsId: '2', speed: 'standard', performanceRating: 1800, endDate: '2025-08-30' }),
      ],
    })]);

    component.onSpeedFilter('blitz');

    const h = component.current()!;
    expect(component.past(h).map(e => e.chessResultsId)).toEqual(['1']);
    expect(component.summary(h).speeds.map(s => s.speed)).toEqual(['blitz']);
    expect(component.summary(h).played).toBe(1);
  });

  /** Angeboten werden nur Klassen, in denen dieses Konto wirklich gespielt hat. */
  it('bietet nur vorhandene Bedenkzeiten als Filter an', async () => {
    const req = await setup();
    req.flush([history({
      entries: [
        played({ chessResultsId: '1', speed: 'blitz' }),
        played({ chessResultsId: '2', speed: 'standard' }),
      ],
    })]);

    expect(component.availableSpeeds()).toEqual(['standard', 'blitz']);
  });

  /**
   * Turniere und Partien sind zwei verschiedene Groessen: fuenf Wochenend-Opens sind fuenf
   * Turniere und rund 25 Partien, eine Ligasaison ein Turnier und drei Partien.
   */
  it('summiert die gespielten Partien je Klasse', async () => {
    const req = await setup();
    req.flush([history({
      entries: [
        played({ speed: 'blitz', gamesPlayed: 9, performanceRating: 1700 }),
        played({ chessResultsId: '2', speed: 'blitz', gamesPlayed: 13, performanceRating: 1700 }),
      ],
    })]);

    const blitz = component.summary(component.current()!).speeds[0];
    expect(blitz.played).toBe(2);
    expect(blitz.games).toBe(22);
  });

  /**
   * Kennt noch keine Karte die Partienzahl, steht KEINE Zahl da statt einer erfundenen Null —
   * die Karten vor der Zaehlung tragen sie nicht, der naechtliche Durchgang holt sie nach.
   */
  it('erfindet keine Partienzahl, wo keine bekannt ist', async () => {
    const req = await setup();
    req.flush([history({ entries: [played({ speed: 'blitz', gamesPlayed: null })] })]);

    expect(component.summary(component.current()!).speeds[0].games).toBeNull();
  });

  /**
   * Direkt nach einem Deploy ist jedes Turnier `unknown` — die Bedenkzeit steht auf einer eigenen
   * Seite, die erst der naechtliche Durchgang holt. Faellt diese Gruppe aus der Auswertung, ist die
   * Uebersicht LEER und die Performance verschwunden. Genau so gemeldet.
   */
  it('zählt Turniere ohne bekannte Bedenkzeit als eigene Gruppe', async () => {
    const req = await setup();
    req.flush([history({
      entries: [
        played({ performanceRating: 1700, speed: 'unknown' }),
        played({ chessResultsId: '2', performanceRating: 1900, speed: 'unknown' }),
      ],
    })]);

    const speeds = component.summary(component.current()!).speeds;
    expect(speeds.map(s => [s.speed, s.played, s.performance])).toEqual([['unknown', 2, 1800]]);
  });

  /** Bekannte Klassen stehen VOR den unklassifizierten. */
  it('stellt die eingeordneten Klassen voran', async () => {
    const req = await setup();
    req.flush([history({
      entries: [
        played({ performanceRating: 1700, speed: 'unknown' }),
        played({ chessResultsId: '2', performanceRating: 1900, speed: 'blitz' }),
      ],
    })]);

    expect(component.summary(component.current()!).speeds.map(s => s.speed))
      .toEqual(['blitz', 'unknown']);
  });

  /**
   * chess-results schreibt eine 0 in die Performance-Spalte, wenn es sie NICHT berechnet hat
   * (Gegner ohne Wertung, sehr wenige Partien, 0 % oder 100 %). Als Wertung gelesen zieht sie den
   * Schnitt nach unten — gemeldet an einem Konto, bei dem vier solche Turniere standen.
   */
  it('rechnet eine Performance von 0 nicht in den Schnitt', async () => {
    const req = await setup();
    req.flush([history({
      entries: [
        played({ chessResultsId: '1', performanceRating: 1800 }),
        played({ chessResultsId: '2', performanceRating: 0 }),
      ],
    })]);

    const speeds = component.summary(component.current()!).speeds;
    // Beide Turniere zaehlen als gespielt, aber nur eines traegt eine Wertung.
    expect(speeds[0].played).toBe(2);
    expect(speeds[0].performance).toBe(1800);
  });

  /** Eine Klasse ohne gewertete Performance bleibt mit ihrer Anzahl stehen. */
  it('unterscheidet „nicht gespielt" von „keine Wertung"', async () => {
    const req = await setup();
    req.flush([history({
      entries: [played({ performanceRating: null, speed: 'rapid' })],
    })]);

    const speeds = component.summary(component.current()!).speeds;
    expect(speeds.length).toBe(1);
    expect(speeds[0].speed).toBe('rapid');
    expect(speeds[0].performance).toBeNull();
  });

  /**
   * Gespielte Turniere stehen nach JAHREN getrennt, neueste zuerst — eine durchlaufende Liste
   * beantwortet die Frage „wie lief die Saison" nicht.
   */
  it('gruppiert die gespielten Turniere nach Jahren, neueste zuerst', async () => {
    const req = await setup();
    req.flush([history({
      entries: [
        played({ chessResultsId: '1', endDate: '2025-08-30', performanceRating: 1700 }),
        played({ chessResultsId: '2', endDate: '2024-05-10', performanceRating: 1600 }),
        played({ chessResultsId: '3', endDate: '2025-01-06', performanceRating: 1800 }),
      ],
    })]);

    const years = component.years(component.current()!);
    expect(years.map(g => g.year)).toEqual(['2025', '2024']);
    expect(years[0].entries.length).toBe(2);
    // Je Jahr dieselbe Auswertung wie oben.
    expect(years[0].speeds[0].performance).toBe(1750);
    expect(years[1].speeds[0].performance).toBe(1600);
  });

  /**
   * Gemeldet als „ich habe Freunde, kann aber keine auswaehlen": wer Freunde OHNE Namen im Profil
   * hat, bekam eine leere Auswahl und keinen Grund dafuer. Sie stehen jetzt da — nur nicht
   * auswaehlbar.
   */
  it('führt Freunde ohne Namen im Profil auf, aber gesperrt', async () => {
    const req = await setup([
      { userId: 7, displayName: 'Mit Name', exact: true, hasName: true, entries: 1 },
      { userId: 8, displayName: 'Ohne Name', exact: false, hasName: false, entries: 0 },
    ]);
    req.flush([history()]);

    expect(component.friends().length).toBe(2);
    expect(component.tabs().filter(t => t.enabled).map(t => t.id)).toEqual([1, 7]);
  });

  /** Ein gesperrter Reiter laedt nichts — dort gibt es nichts zu holen. */
  it('lädt für einen gesperrten Reiter nichts nach', async () => {
    const req = await setup([{ userId: 8, displayName: 'Ohne Name', exact: false, hasName: false, entries: 0 }]);
    req.flush([history()]);

    expect(component.tabs()[1].enabled).toBeFalse();
    // UI-Sweep 2026-10-11 (r2-t-history-disabled-tab): der Reiter ist waehlbar (kein [disabled] mehr — dort erschien
    // der Tooltip mit dem Grund nie), es wird aber nichts geladen, und der Inhalt nennt den Grund.
    component.onTabChange(1);
    fixture.detectChanges();
    http.verify();
    expect(component.blockedTab()?.id).toBe(8);
    const box = fixture.nativeElement.querySelector('.no-name-friend') as HTMLElement;
    expect(box.textContent).toContain('Ohne Name');
    expect(box.textContent).toContain('turnier.history.friendNoName');
    expect(fixture.nativeElement.querySelector('.mat-mdc-tab-disabled')).toBeNull();
  });

  /**
   * Ein fehlendes Ergebnis hat ZWEI Ursachen, und sie verlangen Verschiedenes vom Leser: „wird
   * gerade geholt" heisst warten, „chess-results fuehrt hier keines" heisst, dass Warten nichts
   * bringt. Vorher stand in beiden Faellen „noch kein Ergebnis".
   */
  it('unterscheidet „wird geholt" von „es gibt hier keines"', async () => {
    const req = await setup();
    req.flush([history({
      entries: [
        played({ chessResultsId: '9', hasResult: false, cardFetched: false, points: null, performanceRating: null }),
        played({ chessResultsId: '8', hasResult: false, cardFetched: true, points: null, performanceRating: null }),
      ],
      pending: 1,
    })]);
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('turnier.history.fetchingResult');
    expect(text).toContain('turnier.history.noSingleResult');

    // Beide Textzellen spannen ueber die vier Zahlenspalten. Vorher (ungueltiges colspan auf
    // einem span) standen sie in der 3rem-Punktespalte und brachen wortweise um — eine
    // 78px hohe Zeile mitten in der Tabelle.
    const cells = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.row .row-num.span-rest'));
    expect(cells.length).toBe(2);
    // Das ist das SCHREIBTISCH-Raster; am Handy (<= 768 px) nimmt die Zelle die ganze zweite
    // Zeile. Deshalb den Viewport festlegen statt die Fensterbreite von Karma zu erben.
    await withViewport(1024, () => {
      for (const cell of cells) {
        const style = getComputedStyle(cell);
        expect(style.gridColumnStart).toBe('3');
        expect(style.gridColumnEnd).toBe('-1');
        expect(style.whiteSpace).toBe('nowrap');
      }
    });
  });

  /**
   * Gemeldet auf 360/375px: unter „Kommt noch" war die Zeile breiter als die Karte, „9 Runden"
   * ragte rechts heraus und die SEITE bekam horizontalen Scroll — die Spaltenminima (6.5rem +
   * 10rem + 5rem + Abstaende = 360px) passten in keine 329px breite Karte. Der Name darf jetzt
   * auf 0 schrumpfen (Ellipse), die Rundenspalte nimmt nur ihre Textbreite.
   */
  it('passt „Kommt noch" auf einem 390px-Handy in die Karte, ohne seitwaerts ueberzulaufen', async () => {
    const req = await setup();
    const host = fixture.nativeElement as HTMLElement;
    // Hochkant-Handy nachstellen (iPhone-Breite), damit die Messung nicht vom Karma-Fenster abhaengt.
    host.style.display = 'block';
    host.style.width = '390px';
    host.style.overflowX = 'hidden';   // wie ein Viewport: was rauslaeuft, wuerde hier scrollen
    // Echter Text statt des Schluessels, damit die Rundenspalte so breit ist wie in der App.
    TestBed.inject(TranslateService).setTranslation('en', {
      turnier: { history: { roundsShort: '{{count}} rounds' } },
    }, true);

    const future = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
    req.flush([history({
      entries: [played({
        chessResultsId: '2', name: 'Tiroler Landesmeisterschaft im Schnellschach 2026 (Gruppe A)',
        endDate: future, rank: null, hasResult: false, rounds: 9,
      })],
    })]);
    fixture.detectChanges();

    const row = host.querySelector('.row.upcoming') as HTMLElement | null;
    expect(row).withContext('Zeile unter „Kommt noch" gerendert').toBeTruthy();
    const meta = row!.querySelector('.row-meta') as HTMLElement;
    expect(meta.textContent?.trim()).toBe('9 rounds');
    // Die Rundenspalte endet INNERHALB der Zeile (gegen den Ist-Stand: ~40px rechts daneben) …
    expect(meta.getBoundingClientRect().right).toBeLessThanOrEqual(row!.getBoundingClientRect().right + 1);
    // … der lange Name wird abgeschnitten statt die Zeile zu weiten …
    const name = row!.querySelector('.row-name') as HTMLElement;
    expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
    // … und die Seite selbst wird nicht breiter.
    expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth + 1);
  });

  /**
   * Gemeldet als „horizontaler Overflow" auf der Verlaufsseite (360px): die Zusammenfassung im
   * Kopf — „19 Turniere gespielt · Turnier 1862 (67 Partien) · Schnell 1829 (9 Partien) · Blitz …"
   * — war 493px breit in einem 315px-Rahmen. Die Bloecke je Bedenkzeit sind nowrap, und Angular
   * wirft den Leerraum zwischen den Elementen weg; als Fliesstext gab es keine Umbruchstelle.
   * Als Flex-Zeile brechen die Bloecke einzeln um.
   */
  it('bricht die Zusammenfassung im Kopf um, statt die Karte zu weiten (360px)', async () => {
    const req = await setup();
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = '360px';
    host.style.overflowX = 'hidden';
    // Echte Texte statt Schluessel, damit die Zeile so breit ist wie in der App.
    TestBed.inject(TranslateService).setTranslation('en', {
      turnier: { history: {
        playedCount: '{{count}} tournaments played', countGames: '{{count}} games',
        speed: { standard: 'Standard', rapid: 'Rapid', blitz: 'Blitz' },
      } },
    }, true);

    req.flush([history({
      entries: [
        played({ chessResultsId: '1', speed: 'standard', performanceRating: 1862, gamesPlayed: 67 }),
        played({ chessResultsId: '2', speed: 'rapid', performanceRating: 1829, gamesPlayed: 9 }),
        played({ chessResultsId: '3', speed: 'blitz', performanceRating: 1650, gamesPlayed: 12 }),
      ],
    })]);
    fixture.detectChanges();

    const head = host.querySelector('.player-head') as HTMLElement;
    const summary = head.querySelector('.summary') as HTMLElement;
    expect(summary.querySelectorAll('.speed-sum').length).toBe(3);
    // Der Kopf wird nicht breiter als die Karte (gegen den Ist-Stand: 493 > 315) …
    expect(head.scrollWidth).toBeLessThanOrEqual(head.clientWidth + 1);
    expect(summary.getBoundingClientRect().right).toBeLessThanOrEqual(host.getBoundingClientRect().right + 1);
    // … weil die Bloecke umbrechen: mehr als eine Zeile hoch.
    const oneLine = parseFloat(getComputedStyle(summary).lineHeight) || 20;
    expect(summary.getBoundingClientRect().height).toBeGreaterThan(oneLine * 1.5);
    // Und die Seite selbst bleibt in ihrer Breite.
    expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth + 1);
  });

  /**
   * Am Handy sind die Ergebniszeilen ZWEIZEILIG (Datum + Name / Punkte · Platz · Performance ·
   * Aenderung) statt einer quer scrollenden Tabelle. Die scrollte zwar in ihrem Container, aber
   * ohne Rollbalken und ohne Hinweis — die Zahlen waren am rechten Rand einfach abgeschnitten,
   * und das sieht aus wie Ueberlauf. Der Bruch haengt an einer Media-Query, und die misst den
   * VIEWPORT; deshalb wird hier das Karma-iframe selbst schmal gestellt (wie in der Navbar-Spec).
   */
  it('zeigt die Ergebniszeilen am Handy zweizeilig, ohne Quer-Scrollen', async () => {
    await withViewport(360, async () => {
      expect(window.innerWidth).withContext('Viewport nicht verstellt').toBeLessThanOrEqual(360);
      const req = await setup();
      const host = fixture.nativeElement as HTMLElement;
      host.style.display = 'block';
      req.flush([history({ entries: [
        played({ chessResultsId: '1', name: 'Kufsteiner Schach Open 2026', points: 2, gamesPlayed: 5, rank: 12, playerCount: 56 }),
        played({ chessResultsId: '2', name: 'Grand Prix PlusCity - Blitz', speed: 'blitz', points: 4.5, gamesPlayed: 9 }),
      ] })]);
      fixture.detectChanges();

      const scroll = host.querySelector('.rows-scroll') as HTMLElement;
      const row = host.querySelector('.row:not(.upcoming)') as HTMLElement;
      expect(row).withContext('Ergebniszeile gerendert').toBeTruthy();
      // Nichts scrollt quer: Tabelle so breit wie ihr Rahmen (gegen den Ist-Stand: 592 > 315) …
      expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 1);
      expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(host.getBoundingClientRect().right + 1);
      // … weil die Zahlen in die ZWEITE Zeile ruecken: Punkte stehen unter dem Datum.
      const date = row.querySelector('.row-date') as HTMLElement;
      const pts = row.querySelector('.row-num.pts') as HTMLElement;
      const change = row.querySelector('.row-num.change') as HTMLElement;
      expect(pts.getBoundingClientRect().top).toBeGreaterThan(date.getBoundingClientRect().bottom - 1);
      expect(Math.abs(change.getBoundingClientRect().top - pts.getBoundingClientRect().top)).toBeLessThan(4);
    });
  });

  /**
   * Ein Klick fuehrt auf das TURNIER, nicht ins Verzeichnis. Vorher ging er auf
   * `/tournaments/calendar/{id}` und landete bei der Mehrheit der Verlaufs-Eintraege auf „steht
   * (noch) nicht im Verzeichnis" — und das heilt nicht: der naechtliche Sweep liest nur 30 Tage
   * zurueck, ein 2024 gespieltes Turnier steht dort NIE.
   */
  it('führt bei einem schon geholten Turnier direkt zu dessen Seite', async () => {
    const req = await setup();
    req.flush([history()]);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);

    component.open(played());

    http.expectOne('/api/tournaments/1107064').flush({ id: 42, chessResultsId: '1107064', name: 'X' });

    expect(navigate).toHaveBeenCalledWith(['/tournaments', 42]);
    expect(component.opening()).toBeNull();
  });

  /** Ist es NICHT geholt, wird der Holen-Auftrag eingereiht — der einzige Weg dorthin. */
  it('reiht das Holen ein, wenn das Turnier fehlt', async () => {
    const req = await setup();
    req.flush([history()]);

    component.open(played());

    http.expectOne('/api/tournaments/1107064')
      .flush('weg', { status: 404, statusText: 'Not Found' });
    const crawl = http.expectOne({ method: 'POST', url: '/api/tournaments/crawl' });
    expect(crawl.request.body).toEqual({ chessResultsId: '1107064', jobType: 'Full' });
    crawl.flush({ id: 7, status: 'Pending' });

    expect(component.opening()).toBe('1107064');
  });

  /** Laesst sich der Auftrag nicht einreihen, wird das gesagt statt endlos gewartet. */
  it('meldet einen gescheiterten Holen-Auftrag', async () => {
    const req = await setup();
    req.flush([history()]);
    const warn = spyOn(TestBed.inject(SnackbarService), 'warn');

    component.open(played());
    http.expectOne('/api/tournaments/1107064')
      .flush('weg', { status: 404, statusText: 'Not Found' });
    http.expectOne({ method: 'POST', url: '/api/tournaments/crawl' })
      .flush(null, { status: 500, statusText: 'Server Error' });

    expect(warn).toHaveBeenCalled();
    expect(component.opening()).toBeNull();
  });

  /**
   * Ueberholte Antworten duerfen die Tabelle nicht bestimmen: wer waehrend eines laufenden
   * Abrufs umschaltet, bekaeme sonst den Stand der alten Auswahl.
   */
  it('verwirft die Antwort eines überholten Reiters', async () => {
    const first = await setup([{ userId: 7, displayName: 'Freund', exact: true, hasName: true, entries: 1 }]);

    component.onTabChange(1);
    const second = http.expectOne(r => r.url === '/api/tournament-history');

    // Die ALTE Antwort trifft nach dem Wechsel ein und darf den Reiter nicht bestimmen.
    second.flush([history({ userId: 7, displayName: 'Freund' })]);
    first.flush([history()]);

    expect(component.current()?.userId).toBe(7);
  });

  it('merkt den Reiter über den Seitenwechsel hinweg', async () => {
    const first = await setup([{ userId: 7, displayName: 'Freund', exact: true, hasName: true, entries: 1 }]);
    first.flush([history()]);
    component.onTabChange(1);
    http.expectOne(r => r.url === '/api/tournament-history')
      .flush([history({ userId: 7, displayName: 'Freund' })]);

    TestBed.resetTestingModule();
    const again = await setup([{ userId: 7, displayName: 'Freund', exact: true, hasName: true, entries: 1 }]);

    expect(again.request.params.get('userIds')).toBe('7');
    again.flush([history({ userId: 7, displayName: 'Freund' })]);
  });

  /**
   * Der gemerkte Reiter kann weg sein (Freundschaft aufgeloest) — dann zurueck auf den eigenen,
   * statt auf einen Reiter zu zeigen, den es nicht mehr gibt.
   */
  it('fällt auf den eigenen Reiter zurück, wenn der gemerkte fehlt', async () => {
    const first = await setup([{ userId: 7, displayName: 'Freund', exact: true, hasName: true, entries: 1 }]);
    first.flush([history()]);
    component.onTabChange(1);
    http.expectOne(r => r.url === '/api/tournament-history')
      .flush([history({ userId: 7, displayName: 'Freund' })]);

    TestBed.resetTestingModule();
    const again = await setup([]);          // der Freund ist weg
    expect(again.request.params.get('userIds')).toBe('7');
    again.flush([history({ userId: 7, displayName: 'Freund' })]);

    const back = http.expectOne(r => r.url === '/api/tournament-history');
    expect(back.request.params.get('userIds')).toBe('1');
    back.flush([history()]);
    expect(component.activeKey()).toBe('u:1');
  });

  // ----- Verfolgte Spieler ------------------------------------------------

  /**
   * Der Kern des Features: ein verfolgter Spieler steht als eigener Reiter neben den Konten. Sein
   * Verlauf kommt ueber einen EIGENEN Weg — dort ist die Zahl ein Eintrag der eigenen Liste, im
   * Konten-Weg waere dieselbe Zahl ein fremdes Konto.
   */
  it('stellt verfolgte Spieler als eigene Reiter neben die Konten', async () => {
    const req = await setup(
      [{ userId: 7, displayName: 'Freund', exact: true, hasName: true, entries: 1 }],
      [tracked({ id: 3, displayName: 'Oberschmid, Patrik' })]);
    req.flush([history()]);

    expect(component.tabs().map(t => t.key)).toEqual(['u:1', 'u:7', 't:3']);
    expect(component.tabs()[2].label).toBe('Oberschmid, Patrik');

    component.onTabChange(2);

    const followed = http.expectOne('/api/tournament-history/tracked/3');
    followed.flush(history({ userId: 0, displayName: 'Oberschmid, Patrik' }));
    expect(component.current()?.displayName).toBe('Oberschmid, Patrik');
    http.verify();
  });

  /**
   * Freunde OHNE Eintraege stehen hinter den verfolgten Spielern — vorher kamen alle Freunde
   * zuerst, und wer viele leere Freunde hat, fand die eigens hinzugefuegten Spieler erst am Ende.
   */
  it('stellt Freunde ohne Eintraege hinter die verfolgten Spieler', async () => {
    const req = await setup(
      [
        { userId: 7, displayName: 'Mit Turnieren', exact: true, hasName: true, entries: 4 },
        { userId: 8, displayName: 'Ohne Turniere', exact: true, hasName: true, entries: 0 },
        { userId: 9, displayName: 'Ohne Name', exact: false, hasName: false, entries: 0 },
      ],
      [tracked({ id: 3, displayName: 'Verfolgt' })]);
    req.flush([history()]);

    expect(component.tabs().map(t => t.key)).toEqual(['u:1', 'u:7', 't:3', 'u:8', 'u:9']);
  });

  /**
   * Zwei Reiter mit derselben ZAHL — Konto 3 und Verfolgt-Eintrag 3 — duerfen sich nicht
   * denselben Zwischenspeicher teilen. Genau dafuer ist der Schluessel zusammengesetzt.
   */
  it('haelt Konto und verfolgten Spieler mit derselben Nummer auseinander', async () => {
    const req = await setup(
      [{ userId: 3, displayName: 'Freund Drei', exact: true, hasName: true, entries: 1 }],
      [tracked({ id: 3, displayName: 'Verfolgt Drei' })]);
    req.flush([history()]);

    component.onTabChange(1);
    http.expectOne(r => r.url === '/api/tournament-history')
      .flush([history({ userId: 3, displayName: 'Freund Drei' })]);

    component.onTabChange(2);
    http.expectOne('/api/tournament-history/tracked/3')
      .flush(history({ userId: 0, displayName: 'Verfolgt Drei' }));

    expect(component.current()?.displayName).toBe('Verfolgt Drei');
    component.onTabChange(1);
    expect(component.current()?.displayName).toBe('Freund Drei');
  });

  /**
   * Das „+" steht auch dann da, wenn es nur den eigenen Reiter gibt — wer allein hier ist,
   * braucht es am dringendsten (die Reitergruppe selbst erscheint erst ab zwei Reitern).
   */
  it('zeigt das Plus auch ohne Freunde und ohne Verfolgte', async () => {
    const req = await setup();
    req.flush([history()]);
    fixture.detectChanges();

    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('mat-tab-group')).toBeNull();
    expect(host.querySelector('.track-add')).not.toBeNull();
  });

  /** a1-t-verlauf-verfolgen-ort: ohne Reiter stand „Spieler verfolgen" links, mit Reitern rechts. */
  it('stellt „Spieler verfolgen" auch ohne Reiter an den rechten Rand', async () => {
    const req = await setup();
    req.flush([history()]);
    fixture.detectChanges();

    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('mat-tab-group')).toBeNull();
    const button = host.querySelector('.track-add') as HTMLElement;
    const row = button.parentElement as HTMLElement;
    expect(getComputedStyle(button).marginLeft).not.toBe('0px');
    expect(Math.abs(row.getBoundingClientRect().right - button.getBoundingClientRect().right)).toBeLessThan(2);
  });

  /** d12-t-verlauf-mobile-kopfknoepfe-zweizeilig: am Handy beide Kopfaktionen in EINER Leiste unter dem Titel, nur ein Knopf im DOM. */
  it('am Handy steht „Spieler verfolgen“ neben dem Elo-Rechner im Kopf, sonst neben den Reitern', async () => {
    handset = true;
    try {
      const req = await setup();
      req.flush([history()]);
      fixture.detectChanges();
      const host: HTMLElement = fixture.nativeElement;
      expect(host.querySelectorAll('.track-add').length).toBe(1);
      expect(host.querySelector('.header .head-actions .track-add')).not.toBeNull();
      expect(host.querySelector('.head-actions .elo-calc-open')).not.toBeNull();
      expect(host.querySelector('.whose .track-add')).toBeNull();
    } finally { handset = false; }
  });

  it('Handybreite: alle Kopfknöpfe gleich hoch, mindestens 44 px (d16-t-verlauf-kopfknoepfe-hoehe)', async () => {
    handset = true;
    try {
      const req = await setup();
      req.flush([history()]);
      fixture.detectChanges();
      const buttons = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.head-actions .mat-mdc-outlined-button'));
      expect(buttons.length).toBeGreaterThanOrEqual(2);
      const heights = atWindowWidth(390, () => buttons.map(b => b.getBoundingClientRect().height));
      expect(heights[0]).toBeGreaterThanOrEqual(44);
      expect(new Set(heights).size).withContext(heights.join(' | ')).toBe(1);
    } finally { handset = false; }
  });

  it('Reiter mit Symbol: Name und Zeichen auf einer Linie, Name so hoch wie im Reiter ohne Symbol', async () => {
    const req = await setup([{ userId: 9, displayName: 'Ohne Name', exact: false, hasName: false, entries: 0 }]);
    req.flush([history()]);
    fixture.detectChanges();
    await fixture.whenStable();
    const labels = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.whose-tabs .tab-label'));
    expect(labels.length).toBe(2);
    const textMid = (label: Element) => {
      const range = document.createRange();
      range.selectNode(Array.from(label.childNodes).find(n => n.nodeType === Node.TEXT_NODE && n.textContent!.trim())!);
      const r = range.getBoundingClientRect();
      return (r.top + r.bottom) / 2;
    };
    const icon = labels[1].querySelector('.warn-icon')!.getBoundingClientRect();
    expect(Math.abs((icon.top + icon.bottom) / 2 - textMid(labels[1]))).toBeLessThanOrEqual(1);
    expect(Math.abs(textMid(labels[0]) - textMid(labels[1]))).toBeLessThanOrEqual(1);
  });

  it('Dialoge höchstens 94 % der Fensterbreite (DESIGN 5.6)', async () => {
    (await setup()).flush([history()]);
    const open = spyOn((component as unknown as { dialog: MatDialog }).dialog, 'open')
      .and.returnValue({ afterClosed: () => of(undefined) } as never);
    component.openEloCalculator();
    component.addTracked();
    expect(open.calls.allArgs().map(a => a[1]!.maxWidth)).toEqual(['94vw', '94vw']);
  });

  /** UX-042: am Handy ist der Text des Knopfs ausgeblendet und das Symbol aria-hidden — er hatte keinen zugaenglichen Namen. */
  it('gibt dem Plus einen zugaenglichen Namen, auch wenn der Text am Handy fehlt', async () => {
    const req = await setup();
    req.flush([history()]);
    fixture.detectChanges();

    const button = (fixture.nativeElement as HTMLElement).querySelector('.track-add')!;
    expect(button.getAttribute('aria-label')).toBe('turnier.history.track.add');
    // UI-Sweep t-history-plus: der Text steht auch am Handy da.
    expect(getComputedStyle(button.querySelector('.track-add-label')!).display).not.toBe('none');
  });

  /** „Nicht mehr verfolgen" nimmt den Reiter weg und springt auf den eigenen zurueck. */
  it('entfernt einen verfolgten Spieler und kehrt zum eigenen Reiter zurueck', async () => {
    const req = await setup([], [tracked({ id: 3 })]);
    req.flush([history()]);

    component.onTabChange(1);
    http.expectOne('/api/tournament-history/tracked/3').flush(history({ userId: 0 }));

    component.removeTracked(component.tabs()[1]);
    http.expectOne({ method: 'DELETE', url: '/api/tournament-history/tracked/3' }).flush(null);

    expect(component.tracked()).toEqual([]);
    expect(component.tabs().map(t => t.key)).toEqual(['u:1']);
    expect(component.activeKey()).toBe('u:1');
    // Der eigene Reiter wird dabei aufgefrischt.
    http.expectOne(r => r.url === '/api/tournament-history').flush([history()]);
    http.verify();
  });

  /**
   * Der gemerkte Reiter darf ein VERFOLGTER sein — und er wird erst verworfen, wenn BEIDE Listen
   * da sind. Nach der ersten zu urteilen warf ihn weg, obwohl die zweite ihn gerade mitbringt.
   */
  it('merkt einen verfolgten Reiter über den Seitenwechsel hinweg', async () => {
    const first = await setup([], [tracked({ id: 3 })]);
    first.flush([history()]);
    component.onTabChange(1);
    http.expectOne('/api/tournament-history/tracked/3').flush(history({ userId: 0 }));

    TestBed.resetTestingModule();
    await mount();

    // Der gemerkte Reiter laedt SOFORT — ohne auf die Listen zu warten.
    const again = http.expectOne('/api/tournament-history/tracked/3');
    // Die Freundesliste trifft zuerst ein und kennt ihn nicht; das darf ihn nicht verwerfen.
    http.expectOne('/api/tournament-history/friends').flush([]);
    expect(component.activeKey()).toBe('t:3');
    http.expectOne('/api/tournament-history/tracked').flush([tracked({ id: 3 })]);

    again.flush(history({ userId: 0 }));
    expect(component.activeKey()).toBe('t:3');
  });

  /**
   * Wird ein verfolgter Spieler anderswo entfernt, zeigt der gemerkte Reiter ins Leere — dann
   * zurueck auf den eigenen.
   */
  it('fällt auf den eigenen Reiter zurück, wenn der gemerkte Verfolgte weg ist', async () => {
    const first = await setup([], [tracked({ id: 3 })]);
    first.flush([history()]);
    component.onTabChange(1);
    http.expectOne('/api/tournament-history/tracked/3').flush(history({ userId: 0 }));

    TestBed.resetTestingModule();
    await mount();

    // Der gemerkte Reiter laedt zuerst — beide Listen kennen ihn danach nicht mehr.
    const again = http.expectOne('/api/tournament-history/tracked/3');
    http.expectOne('/api/tournament-history/friends').flush([]);
    http.expectOne('/api/tournament-history/tracked').flush([]);
    again.flush(history({ userId: 0 }));

    const back = http.expectOne(r => r.url === '/api/tournament-history');
    expect(back.request.params.get('userIds')).toBe('1');
    back.flush([history()]);
    expect(component.activeKey()).toBe('u:1');
  });

  // ----- Lichess-Übertragungen (1.068.0) ------------------------------------------------------------

  it('zeigt eine laufende Lichess-Übertragung oben mit Stand und Link auf die eigenen Live-Bretter (WM Gukesh–Sindarov)', async () => {
    broadcastReply = () => ({ fideId: '14205483', pending: false, items: [broadcast()] });
    const req = await setup();
    req.flush([history({ fideId: '14205483' })]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(broadcastUrls).toEqual(['/api/tournament-history/broadcasts?userId=1']);
    const el = fixture.nativeElement as HTMLElement;
    const head = el.querySelector('h3.bc-head');
    expect(head?.textContent).toContain('turnier.history.broadcasts.live');
    const row = el.querySelector<HTMLAnchorElement>('.bc-live a.row')!;
    expect(row.getAttribute('href')).toBe('/live/lichess/b0ACq4LF?fide=14205483');
    expect(row.textContent).toContain('FIDE World Chess Championship 2026');
    expect(row.textContent).toContain('3/5');
    expect(row.querySelector('.bc-badge')).not.toBeNull();
    const lichess = el.querySelector<HTMLAnchorElement>('.bc-live a.row-link')!;
    expect(lichess.href).toBe('https://lichess.org/broadcast/-/qfkdt8mn');
  });

  it('dasselbe Turnier in beiden Quellen: die chess-results-Zeile bleibt und bekommt nur den Live-Link', async () => {
    broadcastReply = () => ({ fideId: '1693034', pending: false, items: [broadcast({ live: false, roundOngoing: false, chessResultsIds: ['1107064'] })] });
    const req = await setup();
    req.flush([history({ fideId: '1693034' })]);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('a.bc-row')).toBeNull();
    const live = el.querySelector<HTMLAnchorElement>('a.row-live')!;
    expect(live.getAttribute('href')).toBe('/live/lichess/b0ACq4LF?fide=1693034');
    expect(component.currentBroadcasts().extra).toEqual([]);
  });

  it('verfolgter Spieler: Übertragungen über den eigenen Weg', async () => {
    localStorage.setItem(TournamentHistoryComponent.ViewKey, JSON.stringify({ tab: 't:3' }));
    broadcastReply = () => ({ fideId: '14205483', pending: false, items: [broadcast({ live: false })] });
    await mount();
    http.expectOne('/api/tournament-history/tracked/3').flush(history({ userId: 0, entries: [] }));
    http.expectOne('/api/tournament-history/friends').flush([]);
    http.expectOne('/api/tournament-history/tracked').flush([tracked()]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(broadcastUrls).toEqual(['/api/tournament-history/tracked/3/broadcasts']);
    expect(component.pastBroadcasts().length).toBe(1);
    // Kein „keine Turniere“, wenn Lichess etwas kennt.
    expect((fixture.nativeElement as HTMLElement).querySelector('p.empty-state')).toBeNull();
  });
});

/** UI-Sweep u1 (u1-x-breite-stufe): Tabellenseite wird erst ab 2400 px breiter (--page-max-width-wide). */
describe('TournamentHistoryComponent Breitbild-Stufe (u1-x-breite-stufe)', () => {
  const css = ((TournamentHistoryComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
    .replace(/%NS%/g, '').replace(/\s+/g, '');
  it('nimmt ab 2400 px die breite Seitenbreite, darunter --page-max-width', () => {
    const at = css.indexOf('@media(min-width:2400px)');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at)).toMatch(/\.page[^{]*\{max-width:min\(var\(--page-max-width-wide,1880px\),96vw\)/);
    expect(css.slice(0, at)).toContain('max-width:min(var(--page-max-width),96vw)');
    expect(css.slice(0, at)).not.toContain('page-max-width-wide');
  });
});


/** UI-Sweep b1 (b1-t-seitenpolster-handy-8px): am Handy 16 px Seitenpolster statt 8 px (DESIGN 3.2). */
describe('TournamentHistoryComponent Seitenpolster am Handy (b1)', () => {
  it('setzt unter 769 px .page auf 16 px seitlich', () => {
    const css = ((TournamentHistoryComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
      .replace(/%NS%/g, '').replace(/\s+/g, '');
    const mobile = css.slice(css.indexOf('@media(max-width:768px)'));
    expect(mobile).toMatch(/\.page[^{]*\{padding:0\.75rem1rem;?\}/);
    expect(css).not.toContain('padding:0.75rem0.5rem');
  });
});
