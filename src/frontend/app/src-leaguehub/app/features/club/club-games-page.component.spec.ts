import { provideTestClub } from '../../core/club-context.testing';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, flush, flushMicrotasks } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '@rh/core/auth.service';
import { ClubApiService, ClubClient } from '../../core/club-api.service';
import { LeagueApiService } from '../../core/league-api.service';
import { ClubGame, ClubGameAnalysis } from '../../core/club.models';
import { ClubGamesPageComponent } from './club-games-page.component';
import { LineupsApiService } from '../../core/lineups';
import { of } from 'rxjs';
import { ConfirmService } from '@rh/shared/confirm-dialog/confirm-dialog.component';

const G = (id: number, extra: Partial<ClubGame> = {}): ClubGame => ({
  id, year: 2024, white: 'Testdorf', black: 'Hengl, Philip', whiteFide: null, blackFide: '222', whiteElo: null, blackElo: 2172,
  result: '1-0', event: null, plies: 22, opening: '1.e4 c5 2.Nf3 d6', anonymized: true, canDelete: false, ...extra,
});

describe('ClubGamesPageComponent', () => {
  let fixture: ComponentFixture<ClubGamesPageComponent>;
  let api: jasmine.SpyObj<ClubClient>;
  /** Rückfrage (ConfirmService) — Vorgabe „ja", je Test umstellbar. */
  let confirmAsk: jasmine.Spy;
  let perms: Set<string>;
  let lineups: jasmine.SpyObj<LineupsApiService>;

  beforeEach(() => {
    confirmAsk = jasmine.createSpy('ask').and.returnValue(of(true));
    perms = new Set(['league.view', 'league.contribute']);
    lineups = jasmine.createSpyObj<LineupsApiService>('LineupsApiService', ['clubGameMarkCounts', 'clubGameReviews']);
    lineups.clubGameMarkCounts.and.resolveTo({});
    lineups.clubGameReviews.and.resolveTo({});
    api = jasmine.createSpyObj<ClubClient>('ClubClient', ['list', 'deleteGame', 'pgn', 'updateGame', 'players', 'game', 'evalsUrl']);
    api.evalsUrl.and.callFake((id: number) => `/api/league/club/games/${id}/evals`);
    api.players.and.resolveTo([]);
    api.list.and.resolveTo({ total: 2, page: 1, pageSize: 50, items: [G(1), G(2, { white: 'Oberschmid, Patrik', whiteFide: '900', anonymized: false, canDelete: true })] });
  });

  function create(routeData: Record<string, unknown> = {}, query: Record<string, string> = {}): HTMLElement {
    TestBed.configureTestingModule({
      imports: [ClubGamesPageComponent],
      providers: [provideTestClub(), { provide: ConfirmService, useValue: { ask: (...a: unknown[]) => confirmAsk(...a) } }, 
        provideRouter([]),
        provideTranslateService({ fallbackLang: 'de' }), provideHttpClient(), provideHttpClientTesting(),
        { provide: ClubApiService, useValue: { client: () => api } },
        { provide: LineupsApiService, useValue: lineups },
        { provide: LeagueApiService, useValue: jasmine.createSpyObj('LeagueApiService', ['card', 'pgn']) },
        { provide: AuthService, useValue: { has: (p: string) => perms.has(p), currentUser: { username: 'patrik' }, isLoggedIn: true } },
        { provide: ActivatedRoute, useValue: { snapshot: { data: routeData, queryParamMap: convertToParamMap(query) } } },
      ],
    });
    fixture = TestBed.createComponent(ClubGamesPageComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  // 0.851.0, Wunsch 2026-10-27: „markiere diese Partien auch so in der Liste Vereinsspiele"
  it('zeigt „◆ n" und „!! n" hinter dem Ergebnis, je Seite nachgeladen', fakeAsync(() => {
    lineups.clubGameMarkCounts.and.resolveTo({ '2': 3 });
    lineups.clubGameReviews.and.resolveTo({ '1': {
      pgn: '[SetUp "1"]\n[FEN "rnbq1rk1/pppnbppp/4p3/3pP3/3P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 5 7"]\n\n7. Bxh7+ *\n',
      evals: { status: 'done', analyzed: 1, total: 1, targetDepth: 20, final: { cp: 150 },
        plies: [{ ply: 0, cp: 150, depth: 20, bestUci: 'd3h7', playedUci: 'd3h7', playedCp: 150, secondCp: 50 }] } } });
    const el = create();
    flush();
    fixture.detectChanges();
    expect(lineups.clubGameMarkCounts).toHaveBeenCalledOnceWith([1, 2]);
    const rows = el.querySelectorAll('tr.game');
    // 0.852.0: Abzeichen in der Spalte „Analyse" (nicht am Ergebnis) und in der Fußzeile der Handy-Karte
    expect(rows[0].querySelector('.analysis-cell .gb-brilliant')?.textContent?.trim()).toBe('!!');
    expect(rows[0].querySelector('.gb-mark')).toBeNull();
    expect(rows[1].querySelector('.analysis-cell .gb-mark')?.textContent?.trim()).toBe('+3');
    expect(rows[1].querySelector('.gc-foot .gb-mark')?.textContent?.trim()).toBe('+3');
    expect(rows[1].querySelector('td.num:nth-of-type(4) lh-game-badges')).toBeNull();
    discardPeriodicTasks();
  }));

  // 0.854.0: der Server liefert geerntete Partien mit fertigen „!!"-Halbzügen — ohne PGN und Bewertungen, nichts zu rechnen.
  it('übernimmt vorgerechnete „!!"-Halbzüge vom Server', fakeAsync(() => {
    lineups.clubGameMarkCounts.and.resolveTo({ '2': 1 });   // damit die Spalte „Analyse" steht
    lineups.clubGameReviews.and.resolveTo({ '1': { brilliant: [42, 46] }, '2': { brilliant: [] } });
    const el = create();
    flush();
    fixture.detectChanges();
    const rows = el.querySelectorAll('tr.game');
    expect(rows[0].querySelector('.analysis-cell .gb-brilliant')?.textContent?.trim()).toBe('!!2');
    expect(rows[1].querySelector('.gb-brilliant')).toBeNull();
    discardPeriodicTasks();
  }));

  it('?bearbeiten=<id> öffnet diese Partie gleich zum Bearbeiten (0.675.0)', fakeAsync(() => {
    create({}, { bearbeiten: '2' });
    flushMicrotasks();
    expect((fixture.componentInstance as any).editing()?.id).toBe(2);
  }));

  it('?bearbeiten=<id> einer Partie außerhalb der ersten Seite holt sie nach und reiht sie vorn ein', fakeAsync(() => {
    api.game.and.resolveTo({ ...G(99, { canDelete: true }), pgn: '1. e4 *' });
    create({}, { bearbeiten: '99' });
    flushMicrotasks();
    const c = fixture.componentInstance as any;
    expect(api.game).toHaveBeenCalledWith(99);
    expect(c.items()[0].id).toBe(99);
    expect(c.editing()?.id).toBe(99);
  }));

  // d15-l-bearbeiten-link-ziel-nicht-sichtbar: der Satz stand über der Liste, ohne zu sagen, welche Partie gemeint ist.
  it('?bearbeiten=<id> ohne Recht: nichts aufgeklappt, Hinweis direkt unter dieser Partie', fakeAsync(() => {
    const el = create({}, { bearbeiten: '1' });
    flushMicrotasks();
    fixture.detectChanges();
    const c = fixture.componentInstance as any;
    expect(c.editing()).toBeNull();
    expect(el.querySelector('.update-msg')?.textContent?.trim()).toBe('');
    const row = el.querySelector('tr.game[data-game="1"]')!;
    expect(row.nextElementSibling?.classList).toContain('edit-row');
    expect(row.nextElementSibling?.textContent).toContain('Diese Partie darfst du nicht ändern.');
    expect(el.querySelectorAll('tr.edit-row').length).toBe(1);
  }));

  for (const [recht, id] of [['mit', '2'], ['ohne', '1']] as const) {
    it(`?bearbeiten=<id> ${recht} Recht rollt zur Partie, wenn sie nicht ganz im Bild steht`, fakeAsync(() => {
      const el = create({}, { bearbeiten: id });
      el.style.display = 'block';
      el.style.marginTop = '3000px';
      const scroll = spyOn(Element.prototype, 'scrollIntoView');
      flushMicrotasks();
      fixture.detectChanges();
      flush();
      expect(scroll).toHaveBeenCalledOnceWith({ block: 'start' });
      expect((scroll.calls.first().object as HTMLElement).dataset['game']).toBe(id);
      discardPeriodicTasks();
    }));
  }

  // Ab 641 px klebt der Tabellenkopf an der Fensteroberkante: er darf die Zeile mit den Spielernamen nicht verdecken.
  it('?bearbeiten=<id>: die Zeile liegt nach dem Rollen unter dem klebenden Tabellenkopf', fakeAsync(() => {
    const el = create({}, { bearbeiten: '2' });
    el.style.cssText = 'display: block; margin: 3000px 0';
    flushMicrotasks();
    fixture.detectChanges();
    flush();
    const row = el.querySelector('tr.game[data-game="2"]')!.getBoundingClientRect();
    const head = el.querySelector('thead th')!.getBoundingClientRect();
    expect(head.height).toBeGreaterThan(0);
    expect(row.top).toBeGreaterThanOrEqual(head.bottom);
    expect(row.top).toBeLessThan(100);
    window.scrollTo(0, 0);
    discardPeriodicTasks();
  }));

  it('?bearbeiten=<id>: eine vom klebenden Kopf verdeckte Zeile gilt nicht als sichtbar', fakeAsync(() => {
    const el = create({}, { bearbeiten: '1' });
    el.style.cssText = 'display: block; margin: 3000px 0';
    flushMicrotasks();
    fixture.detectChanges();
    flush();
    window.scrollTo(0, window.scrollY + el.querySelector('tr.game[data-game="1"]')!.getBoundingClientRect().top - 5);
    const scroll = spyOn(Element.prototype, 'scrollIntoView');
    (fixture.componentInstance as any).revealGame(1);
    expect(scroll).toHaveBeenCalledOnceWith({ block: 'start' });
    window.scrollTo(0, 0);
    discardPeriodicTasks();
  }));

  // d15-l-vereinspartien-zwei-hauptknoepfe (DESIGN 2 Nr. 1): eine primäre Aktion je Ansicht
  it('mit offenem Formular ist nur „Speichern" gefüllt, danach wieder „Partien hinzufügen"', fakeAsync(() => {
    const el = create({}, { bearbeiten: '2' });
    flushMicrotasks();
    fixture.detectChanges();
    const filled = () => Array.from(el.querySelectorAll('.btn-pri')).map(b => b.textContent!.trim());
    expect(filled()).toEqual(['Speichern']);
    expect(el.querySelector('.add-games')?.classList).toContain('btn-sec');
    (Array.from(el.querySelectorAll('.side-edit .btn-link')).find(b => b.textContent!.trim() === 'Abbrechen') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(filled().length).toBe(2);            // breite und schmale Fassung von „Partien hinzufügen"
    expect(filled().every(t => t.includes('Partien hinzufügen'))).toBeTrue();
    expect(el.querySelector('.add-games')?.classList).not.toContain('btn-sec');
  }));

  it('die Vereinspartien fragen alle ab', fakeAsync(() => {
    create();
    flushMicrotasks();
    expect(api.list).toHaveBeenCalledWith(null, null, 1);
  }));

  it('„Analyse" springt auf RookHubs Partieseite der Vereinspartie (0.653.0)', fakeAsync(() => {
    create();
    flushMicrotasks();
    const c = fixture.componentInstance as any;
    const jump = spyOn(c.handoff, 'jumpToRookHub').and.resolveTo();
    c.openInRookHub(G(7));
    expect(jump).toHaveBeenCalledWith('club-games/7?ask=1');   // drüben „mit/ohne Engine“ (0.855.2)
  }));

  it('Strg+Klick und Mittelklick öffnen die Partie in einem neuen Tab, die rechte Maustaste springt nicht (0.969.1)', fakeAsync(() => {
    create();
    flushMicrotasks();
    const c = fixture.componentInstance as any;
    const jump = spyOn(c.handoff, 'jumpToRookHub').and.resolveTo();
    c.openInRookHub(G(7), new MouseEvent('click', { ctrlKey: true }));
    expect(jump).toHaveBeenCalledWith('club-games/7?ask=1', true);
    jump.calls.reset();
    c.openInRookHub(G(7), new MouseEvent('auxclick', { button: 1 }));
    expect(jump).toHaveBeenCalledWith('club-games/7?ask=1', true);
    jump.calls.reset();
    c.openInRookHub(G(7), new MouseEvent('auxclick', { button: 2 }));
    expect(jump).not.toHaveBeenCalled();
    c.openInRookHub(G(7), new MouseEvent('click'));
    expect(jump).toHaveBeenCalledWith('club-games/7?ask=1');
  }));

  it('Ergebnis, Zugfolge und Züge öffnen angemeldet die RookHub-Partieseite; ohne RookHub bleibt es Text (0.926.0)', fakeAsync(() => {
    create();
    flushMicrotasks();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('tr.game .cell-open')).toBeNull();
    const c = fixture.componentInstance as any;
    c.rookHub = 'https://rookhub.example';
    c.items.update((v: unknown[]) => [...v]);
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const jump = spyOn(c.handoff, 'jumpToRookHub').and.resolveTo();
    const links = el.querySelectorAll<HTMLButtonElement>('tr.game > td:not(.card-cell) .cell-open');
    expect(links.length).toBeGreaterThanOrEqual(3);
    links.forEach(b => b.click());
    expect(jump).toHaveBeenCalledTimes(links.length);
    expect(jump.calls.first().args[0]).toMatch(/^club-games\/\d+\?ask=1$/);
  }));

  it('Ligaspieler ohne FIDE-ID: kein Bleistift, sondern „ohne FIDE-ID"; unbekannte Namen behalten ihn (0.594.0)', fakeAsync(() => {
    api.list.and.resolveTo({ total: 2, page: 1, pageSize: 50, items: [
      G(1, { black: 'Kinsiz, Atlas', blackFide: null, blackInRoster: true, canDelete: true }),
      G(2, { black: 'Niemand, Kennt', blackFide: null, canDelete: true }),
    ] });
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const rows = el.querySelectorAll('tbody tr.game');
    expect(rows[0].querySelector('.pl-nofide')?.textContent).toContain('ohne FIDE-ID');
    expect(rows[0].textContent).not.toContain('✎');
    expect(rows[1].querySelector('.pl.unknown')?.textContent).toContain('✎');
  }));

  it('zeigt die Partien: Jahr, Namen (Ligaspieler anklickbar), Eröffnung deutsch, Löschen nur wo erlaubt', fakeAsync(() => {
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const rows = el.querySelectorAll('tbody tr.game');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('2024');
    expect(rows[0].querySelector('.anon')?.textContent).toBe('Testdorf');
    expect(rows[0].querySelector('button.pl')?.textContent).toContain('Hengl, Philip');
    expect(rows[0].textContent).toContain('1.e4 c5 2.Sf3 d6');
    expect(rows[0].querySelector('.more-btn')).toBeNull();            // nichts zu bearbeiten, kein RookHub in Tests
    expect(rows[1].querySelector('.more-btn')).not.toBeNull();
    expect(el.textContent).toContain('2 Partien');
    expect(el.querySelector('a.btn-pri')?.textContent).toContain('Partien hinzufügen');
  }));

  // UI-Sweep 2026-10-11 (d2-l-vereinspartien-vorlauf): ein Satz + (i), Herunterladen als Textknopf in der Zählerzeile
  it('Erklärtext steht hinter (i); „PGN herunterladen" und „Partien hinzufügen" stehen in der Zählerzeile', fakeAsync(() => {
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    expect(el.querySelector('.club-intro')?.textContent).not.toContain('Vom Datum bleibt nur das Jahr');
    // Handy-Fassung: Zählerzeile; breit (z2-l-verein-steuerzeilen): Anzahl + PGN neben der Überschrift, Hinzufügen in der Suchzeile.
    expect(el.querySelector('.stand .btn-link.pgn-dl.cg-narrow')?.textContent).toContain('PGN herunterladen');
    expect(el.querySelector('.stand a.add-games.cg-narrow')).not.toBeNull();
    expect(el.querySelector('.club-head .head-count.cg-wide')?.textContent).toContain('2 Partien');
    expect(el.querySelector('.club-head .btn-link.pgn-dl.cg-wide')?.textContent).toContain('PGN herunterladen');
    expect(el.querySelector('.club-search a.search-add.cg-wide')?.textContent).toContain('Partien hinzufügen');
    (el.querySelector('.club-intro .chk-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.club-intro .info-panel')?.textContent).toContain('Vom Datum bleibt nur das Jahr');
    // d5-l-verein-info-doppelt: der Kasten wiederholt den Satz darüber nicht („… steht für ein Mitglied …").
    expect(el.querySelector('.club-intro .info-panel')?.textContent).not.toContain('steht für ein Mitglied');
    expect(el.querySelector('.club-intro .info-line')?.textContent).toContain('steht für ein Mitglied ohne Namen');
  }));

  // Wunsch 2026-09-28: „die Spieler sollen alle klickbar sein (Kinsiz, Atlas ist nicht klickbar), Ergebnis anpassbar".
  it('ein Name ohne FIDE-ID öffnet die Korrektur; Spieler wählen und Ergebnis ändern speichert, „Testdorf" bleibt', fakeAsync(() => {
    api.list.and.resolveTo({ total: 1, page: 1, pageSize: 50,
      items: [G(53, { black: 'Kinsiz, Atlas', blackFide: null, blackElo: null, canDelete: true })] });
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const unknown = el.querySelector('button.pl.unknown') as HTMLButtonElement;
    expect(unknown.textContent).toContain('Kinsiz, Atlas');
    unknown.click();
    fixture.detectChanges();
    const editRow = el.querySelector('tr.edit-row') as HTMLElement;
    expect(editRow.textContent).toContain('bleibt anonym');                        // Weiß = Testdorf: kein Suchfeld
    expect(editRow.querySelectorAll('lh-player-search').length).toBe(1);
    const results = Array.from(editRow.querySelectorAll('option')).slice(0, 4);
    expect(results.map(o => o.textContent?.trim())).toEqual(['1–0', '0–1', '½–½', 'unbekannt']);
    const c = fixture.componentInstance;
    c.picked('black', { name: 'Kinsiz, Onur', fide: '6301517', teams: [], club: false, league: false, source: 'mega' });
    c.setResult('0-1');
    api.updateGame.and.resolveTo(G(53, { black: 'Kinsiz, Onur', blackFide: '6301517', result: '0-1', canDelete: true }));
    void c.save();
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.updateGame).toHaveBeenCalledWith(53, { white: null, black: { name: 'Kinsiz, Onur', fide: '6301517', replace: false }, result: '0-1' });
    // ein Spieler von Testdorf: „ersetzen" ist vorgewählt
    c.edit(G(53, { black: 'Kinsiz, Atlas', blackFide: null, canDelete: true }));
    c.picked('black', { name: 'Oberschmid, Patrik', fide: '1693034', teams: ['Testdorf'], club: true });
    expect(c.editing()?.black?.replace).toBeTrue();
    c.editing.set(null);
    const row = el.querySelector('tbody tr') as HTMLElement;
    expect(row.querySelector('button.pl:not(.unknown)')?.textContent).toContain('Kinsiz, Onur');   // jetzt mit Karte
    expect(row.textContent).toContain('0–1');
    expect(el.querySelector('tr.edit-row')).toBeNull();
  }));

  // UX-035: bei 390 px lag die Aktionsspalte (nowrap) 177 px rechts außerhalb — „Bearbeiten“/„Löschen“ nur durch
  // unsichtbares Querwischen erreichbar. Seit dem UI-Sweep 2026-10-10 (l-club-mobile) ist jede Partie am Handy eine Karte:
  // „Weiß – Schwarz“, Ergebnis rechts, Jahr · Eröffnung grau, „Nachspielen“ und ⋮ rechtsbündig.
  it('am Handy (390 px) eine Karte je Partie, die Tabelle läuft nicht quer über (UX-035, l-club-mobile)', async () => {
    api.list.and.resolveTo({ total: 1, page: 1, pageSize: 50, items: [
      G(7, { white: 'Mustermann-Huber, Maximilian', whiteFide: '900', whiteElo: 1860, anonymized: false, canDelete: true,
        analysis: { status: 'done', analyzed: 22, total: 22, accuracyWhite: 87.4, accuracyBlack: 71.6 } })] });
    const el = create();
    el.style.display = 'block';
    el.style.width = '390px';
    await fixture.whenStable();
    fixture.detectChanges();
    const scroll = el.querySelector('.club-scroll') as HTMLElement;
    void scroll.offsetWidth;                      // Layout anstoßen, damit Barlow angefordert wird …
    await (document as unknown as { fonts: { ready: Promise<unknown> } }).fonts.ready;   // … und gemessen wird mit ihr
    const visible = (e: Element | null) => !!e && getComputedStyle(e).display !== 'none';
    const game = el.querySelector('tbody tr.game') as HTMLElement;
    const card = game.querySelector('td.card-cell') as HTMLElement;
    expect(visible(game.querySelector('td.acts'))).toBeFalse();
    expect(visible(card)).toBeTrue();
    expect(card.querySelector('.gc-names')?.textContent).toContain('Mustermann-Huber, Maximilian');
    expect(card.querySelector('.gc-names')?.textContent).toContain('Hengl, Philip');
    expect(card.querySelector('.gc-result')?.textContent?.trim()).toBe('1–0');
    expect(card.querySelector('.gc-meta')?.textContent?.trim()).toBe('2024 · 1.e4 c5 2.Sf3 d6');
    const labels = Array.from(card.querySelectorAll('.gc-acts .btn-link')).map(b => b.textContent?.trim());
    expect(labels).toEqual(['Nachspielen', '⋮']);                         // der Rest steckt im Menü (0.678.0)
    expect(card.getBoundingClientRect().right - (card.querySelector('.gc-acts .more-btn') as HTMLElement).getBoundingClientRect().right)
      .toBeLessThan(12);                                                  // rechtsbündig
    // z2-l-verein-karten-aktionen: „Nachspielen ⋮" in der Zeile von Jahr · Eröffnung, keine eigene Aktionszeile
    const meta = (card.querySelector('.gc-meta') as HTMLElement).getBoundingClientRect();
    const acts = (card.querySelector('.gc-acts') as HTMLElement).getBoundingClientRect();
    expect(acts.top).toBeLessThan(meta.bottom);
    expect(acts.left).toBeGreaterThanOrEqual(meta.right - 1);
    expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
    // breit wie bisher: Aktionen in der Spalte, keine Karte
    el.style.width = '900px';
    expect(visible(game.querySelector('td.acts'))).toBeTrue();
    expect(visible(card)).toBeFalse();
  });

  // UI-Sweep d6 (d6-l-vereinspartien-handy-ueberlauf): eine lange Zugfolge machte die Kartenzelle breiter als das Fenster —
  // „Nachspielen" schnitt ab, ⋮ und Ergebnis lagen außerhalb, die Liste war waagrecht verschoben.
  it('am Handy (390 px) ragt keine Karte über den Container, auch mit langer Eröffnung; „Nachspielen" und ⋮ ganz sichtbar', async () => {
    api.list.and.resolveTo({ total: 2, page: 1, pageSize: 50, items: [
      G(8, { white: 'Mustermann-Huber, Maximilian', black: 'Obergruber, Gottfried', result: '0-1', canDelete: true,
        opening: '1.d4 Nf6 2.Nc3 d5 3.Bf4 Bf5 4.e3 e6 5.Nf3 c5 6.Bb5+ Nc6 7.O-O a6',
        analysis: { status: 'done', analyzed: 22, total: 22, accuracyWhite: 87.4, accuracyBlack: 71.6 } }),
      G(9, { opening: '1.e4 c6' })] });
    const el = create();
    el.style.display = 'block';
    el.style.width = '390px';
    await fixture.whenStable();
    fixture.detectChanges();
    const scroll = el.querySelector('.club-scroll') as HTMLElement;
    void scroll.offsetWidth;
    await (document as unknown as { fonts: { ready: Promise<unknown> } }).fonts.ready;
    const box = scroll.getBoundingClientRect();
    expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
    for (const card of Array.from(el.querySelectorAll<HTMLElement>('tbody tr.game td.card-cell'))) {
      const r = card.getBoundingClientRect();
      expect(r.left).toBeGreaterThanOrEqual(box.left - 0.5);
      expect(r.right).toBeLessThanOrEqual(box.right + 0.5);
      // „Nachspielen", ⋮ (falls vorhanden) und das Ergebnis liegen ganz in der Karte.
      const play = Array.from(card.querySelectorAll<HTMLElement>('.gc-acts .btn-link')).find(b => b.textContent?.trim() === 'Nachspielen')!;
      const parts = [play, card.querySelector<HTMLElement>('.gc-acts .more-btn'), card.querySelector<HTMLElement>('.gc-result')!];
      for (const b of parts.filter((x): x is HTMLElement => !!x)) {
        const br = b.getBoundingClientRect();
        expect(br.width).withContext(b.textContent!.trim()).toBeGreaterThan(0);
        expect(br.left).withContext(b.textContent!.trim()).toBeGreaterThanOrEqual(r.left - 0.5);
        expect(br.right).withContext(b.textContent!.trim()).toBeLessThanOrEqual(r.right + 0.5);
      }
    }
    expect(el.querySelector('tbody tr.game .gc-acts .more-btn')).withContext('erste Partie mit ⋮').not.toBeNull();
    // Die lange Zugfolge kürzt mit „…" statt die Karte zu verbreitern.
    const meta = el.querySelector('tbody tr.game .gc-meta') as HTMLElement;
    expect(meta.scrollWidth).toBeGreaterThan(meta.clientWidth);
    expect(getComputedStyle(meta).textOverflow).toBe('ellipsis');
  });

  // UI-Sweep 2026-10-10 (l-club-table): die Spalte „Analyse“ zeigte nur „–“.
  it('Spalte „Analyse“ nur, wenn mindestens eine Partie einen Wert hat', fakeAsync(() => {
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const heads = () => Array.from(el.querySelectorAll('thead th')).map(t => t.textContent?.trim());
    expect(heads()).not.toContain('Analyse');
    expect(el.querySelectorAll('tbody tr.game')[0].querySelectorAll('td').length).toBe(8);   // 6 + Aktionen + Karte
    expect(el.querySelector('tbody tr.game td.opening')?.getAttribute('title')).toBe('1.e4 c5 2.Sf3 d6');
    fixture.componentInstance.items.update(xs => [{ ...xs[0], analysis: { status: 'running', analyzed: 5, total: 22,
      accuracyWhite: null, accuracyBlack: null } }, ...xs.slice(1)]);
    fixture.detectChanges();
    expect(heads()).toContain('Analyse');
  }));

  it('Löschen fragt nach und nimmt die Zeile heraus', fakeAsync(() => {
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    api.deleteGame.and.resolveTo({});
    (el.querySelectorAll('tbody tr.game')[1].querySelector('.more-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    // b1-l-zeilenmenue-material: Menü im LeagueHub-Stil, „Löschen“ zuletzt und als Gefahr markiert
    expect(document.querySelector('.mat-mdc-menu-panel.lh-menu')).not.toBeNull();
    const items = Array.from(document.querySelectorAll('.lh-menu .mat-mdc-menu-item'));
    expect(items[items.length - 1].classList).toContain('delete-item');
    expect(items[items.length - 1].textContent?.trim()).toBe('Löschen');
    (Array.from(document.querySelectorAll('.mat-mdc-menu-item')).find(b => b.textContent?.trim() === 'Löschen') as HTMLButtonElement).click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.deleteGame).toHaveBeenCalledWith(2);
    expect(el.querySelectorAll('tbody tr.game').length).toBe(1);
    expect(el.textContent).toContain('1 Partie');
  }));

  it('Suche fragt mit dem Begriff, ohne Treffer ein Leerzustand', fakeAsync(() => {
    const el = create();
    flushMicrotasks();
    api.list.and.resolveTo({ total: 0, page: 1, pageSize: 50, items: [] });
    fixture.componentInstance.search(' Hengl ');
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.list).toHaveBeenCalledWith(null, 'Hengl', 1);
    expect(el.textContent).toContain('Nichts gefunden');
  }));

  // UX-034 (b): früher „Lade …" neben „Fehler 500." und kein Weg weiter.
  it('erster Abruf scheitert: kein „Lade …", sondern Fehlerkarte mit „Erneut versuchen"', fakeAsync(() => {
    api.list.and.returnValues(
      Promise.reject(new HttpErrorResponse({ status: 500 })),
      Promise.resolve({ total: 1, page: 1, pageSize: 50, items: [G(1)] }),
    );
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Lade …');
    expect(el.textContent).not.toContain('Fehler 500.');
    const gate = el.querySelector('section.gate')!;
    expect(gate.textContent).toContain('Vereinspartien nicht geladen');
    expect(gate.textContent).toContain('Der Server hatte ein Problem (500)');
    expect(el.querySelector('.stand .update-msg')?.textContent?.trim()).toBe('');   // nicht doppelt
    (gate.querySelector('button') as HTMLButtonElement).click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(el.querySelector('section.gate')).toBeNull();
    expect(el.querySelectorAll('tbody tr.game').length).toBe(1);
    expect(el.textContent).toContain('1 Partie');
  }));

  it('PGN-Download, den der Browser nicht annimmt, sagt es — nicht stumm nichts (F8-006)', fakeAsync(() => {
    create();
    flushMicrotasks();
    api.pgn.and.resolveTo(new Blob(['1. e4 *'], { type: 'application/x-chess-pgn' }));
    spyOn(URL, 'createObjectURL').and.throwError('gesperrt');
    void fixture.componentInstance.download();
    flushMicrotasks();
    expect(api.pgn).toHaveBeenCalledWith(null, null);
    expect(fixture.componentInstance.error()).toBe('Die PGN-Datei konnte nicht geladen werden.');
    expect(fixture.componentInstance.downloading()).toBeFalse();
  }));

  it('ohne Freischaltung kein Abruf', () => {
    perms = new Set();
    const el = create();
    expect(el.textContent).toContain('Nicht freigeschaltet');
    expect(el.textContent).toContain('Angemeldet als patrik.');
    // UX-033: mit nächstem Schritt statt nur einem Satz.
    expect(el.querySelector('lh-access-gate')?.textContent).toContain('Freischaltung anfragen');
    expect(el.querySelector('lh-access-gate')?.textContent).toContain('Mit anderem Konto anmelden');
    expect(api.list).not.toHaveBeenCalled();
  });
  // Wunsch 2026-09-28: „die Partien sollen allen aus dem Verein zur Verfügung stehen" — auch wer nur lesen darf.
  it('Spalte „Analyse": Genauigkeit bzw. Fortschritt; „Nachspielen" klappt Brett und Rückblick auf', fakeAsync(() => {
    perms = new Set(['league.view']);
    const done: ClubGameAnalysis = { status: 'done', analyzed: 22, total: 22, accuracyWhite: 87.4, accuracyBlack: 71.6 };
    api.list.and.resolveTo({ total: 3, page: 1, pageSize: 50, items: [
      G(1, { analysis: done }),
      G(2, { analysis: { status: 'running', analyzed: 5, total: 22, accuracyWhite: null, accuracyBlack: null } }),
      G(3)] });
    api.game.and.resolveTo({ ...G(1, { analysis: done }),
      pgn: '[White "Testdorf"]\n[Black "Hengl, Philip"]\n[Result "1-0"]\n\n1. e4 c5 2. Nf3 d6 1-0\n' });
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const cell = (r: number) => el.querySelectorAll('tbody tr.game')[r].querySelectorAll('td')[6].textContent?.trim();
    expect(cell(0)).toBe('87 · 72');
    expect(cell(1)).toBe('22 %');
    expect(cell(2)).toBe('–');

    const btn = el.querySelector('tbody tr button[aria-expanded]') as HTMLButtonElement;
    expect(btn.textContent).toContain('Nachspielen');
    btn.click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(api.game).toHaveBeenCalledWith(1);
    expect(el.querySelector('tr.edit-row lh-game-replay app-game-review')).not.toBeNull();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/league/club/games/1/evals').flush({ status: 'done', analyzed: 4, total: 4, targetDepth: 20,
      analysisId: 9, plies: [], final: null, bookPlies: [], refining: false, refined: 0 });
    fixture.detectChanges();
    http.expectNone(r => r.url.includes('/explanations'));

    btn.click();                                    // zuklappen
    fixture.detectChanges();
    expect(el.querySelector('tr.edit-row')).toBeNull();
    discardPeriodicTasks();
    flush();
  }));

  it('Partie ohne Analyse: nachspielen ohne Rückblick, mit Hinweis', fakeAsync(() => {
    api.list.and.resolveTo({ total: 1, page: 1, pageSize: 50, items: [G(4)] });
    api.game.and.resolveTo({ ...G(4), pgn: '[White "A"]\n[Black "B"]\n[Result "*"]\n\n1. d4 d5 *\n' });
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    (el.querySelector('tbody tr button[aria-expanded]') as HTMLButtonElement).click();
    flushMicrotasks();
    fixture.detectChanges();
    expect(el.querySelector('tr.edit-row lh-game-replay')).not.toBeNull();
    expect(el.querySelector('app-game-review')).toBeNull();
    expect(el.querySelector('tr.edit-row')?.textContent).toContain('Noch nicht analysiert');
    TestBed.inject(HttpTestingController).verify();
    flush();
  }));

  // d16-l-bearbeiten-ligapartie-auswahl-gekappt
  it('Bearbeiten: gewählte Ligapartie steht ungekürzt unter dem Auswahlfeld', fakeAsync(() => {
    (api as any).gamePairings = jasmine.createSpy('gamePairings').and.resolveTo([{ id: 42, label: '2026/27 · 1. Klasse · Runde 2 · Brett 5 (10.10.2026)', white: 'Binder, Moriz', whiteFide: null,
      black: 'Hengl, Philip', blackFide: null, result: '1-0', whiteOwnClub: true, blackOwnClub: false, exact: true }]);
    api.list.and.resolveTo({ total: 1, page: 1, pageSize: 50, items: [G(2, { canDelete: true, leagueGameId: 42 })] });
    const el = create({}, { bearbeiten: '2' });
    flushMicrotasks();
    fixture.detectChanges();
    flushMicrotasks();
    fixture.detectChanges();
    expect(el.querySelector('.edit-row .pairing-full')?.textContent)
      .toBe('2026/27 · 1. Klasse · Runde 2 · Brett 5 (10.10.2026) — Binder, Moriz – Hengl, Philip');
  }));

  // 0.832.0: vorläufige Zuordnung zur laufenden Runde — Hinweis „vorläufig" + „Bestätigen" (wer bearbeiten darf, also mit leagueGameId).
  it('vorläufige Ligapartie: Hinweis mit Bezeichnung, „Bestätigen" ruft den Server und blendet den Hinweis aus', fakeAsync(() => {
    (api as any).confirmPairing = jasmine.createSpy('confirmPairing').and.resolveTo({ changed: true });
    api.list.and.resolveTo({ total: 2, page: 1, pageSize: 50, items: [
      G(225, { leagueGameId: 19015, leagueGameLabel: '2026/27 · Gebietsklasse · Runde 3 · Brett 2 (24.10.2026)', leaguePairingProvisional: true }),
      G(7, { leagueGameId: 18000, leaguePairingProvisional: false }),
    ] });
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const rows = Array.from(el.querySelectorAll('tr.prov-row'));
    expect(rows.length).toBe(1);
    expect(rows[0].textContent).toContain('vorläufig');
    expect(rows[0].textContent).toContain('Runde 3 · Brett 2');
    (rows[0].querySelector('.prov-confirm') as HTMLButtonElement).click();
    flushMicrotasks();
    fixture.detectChanges();
    expect((api as any).confirmPairing).toHaveBeenCalledWith(225);
    expect(el.querySelector('tr.prov-row')).toBeNull();
    expect((fixture.componentInstance as any).notice()).toContain('bestätigt');
    flush();
  }));

  // UI-Sweep 2026-10-11 (r2-l-dup-game): zwei Fassungen derselben Partie — Hinweis für Verwalter, „ältere archivieren" an der jüngeren.
  it('Dublette: Hinweis an beiden Fassungen, „ältere archivieren" nur an der jüngeren, danach eine Zeile', fakeAsync(() => {
    (api as any).archiveOlder = jasmine.createSpy('archiveOlder').and.resolveTo({ replaced: 1 });
    api.list.and.resolveTo({ total: 3, page: 1, pageSize: 50, items: [G(164, { duplicateIds: [153] }), G(7), G(153, { duplicateIds: [164] })] });
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const rows = Array.from(el.querySelectorAll('tr.dup-row'));
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('gleiche Partie wie #153');
    expect(rows[1].textContent).toContain('neuere Fassung: #164');
    expect(rows[1].querySelector('.dup-archive')).toBeNull();
    (rows[0].querySelector('.dup-archive') as HTMLButtonElement).click();
    flushMicrotasks();
    fixture.detectChanges();
    expect((api as any).archiveOlder).toHaveBeenCalledWith(164);
    const c = fixture.componentInstance as any;
    expect(c.items().map((g: ClubGame) => g.id)).toEqual([164, 7]);
    expect(c.total()).toBe(2);
    expect(el.querySelector('tr.dup-row')).toBeNull();
    expect(c.notice()).toContain('archiviert');
    flush();
  }));

  it('Dublette: Rückfrage abgelehnt → nichts archiviert', fakeAsync(() => {
    (api as any).archiveOlder = jasmine.createSpy('archiveOlder').and.resolveTo({ replaced: 1 });
    confirmAsk.and.returnValue(of(false));
    api.list.and.resolveTo({ total: 2, page: 1, pageSize: 50, items: [G(164, { duplicateIds: [153] }), G(153, { duplicateIds: [164] })] });
    create();
    flushMicrotasks();
    void (fixture.componentInstance as any).archiveOlder(G(164, { duplicateIds: [153] }));
    flushMicrotasks();
    expect((api as any).archiveOlder).not.toHaveBeenCalled();
    flush();
  }));
});
