import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuthService } from '@rh/core/auth.service';
import { provideTranslateService } from '@ngx-translate/core';
import { LeagueApiService } from '@lh/core/league-api.service';
import { MyGamesService } from '@lh/core/my-games.service';
import { PlayerCard, ProfileView } from '@lh/core/league.models';
import { TREE_FILTER_KEY } from './tree-filter';
import { PlayerCardComponent, ligaFotosUrl } from './player-card.component';
import { PLAYER_CARD_API, PlayerCardApi } from './player-card-api';
import { By } from '@angular/platform-browser';
import { TrainingLinesComponent } from './training-lines.component';
import { useRealTranslations } from '@rh/testing/real-translations';
import { registerFormatLocaleData } from '@rh/core/locale-data';

const CARD: PlayerCard = {
  fide: '1606921', name: 'Oberschmid, Patrik', n: 20, years: ['2019', '2026'], src: { Lumbra: 12, 'chess-results': 8 },
  white: { n: 9, first: [['e4', 7, 57], ['d4', 2, null]], lines: [['1.e4 c5 2.Nf3 d6 3.d4 cxd4', 3, 50]] },
  black_e4: { n: 6, first: [['c5', 6, 42]], lines: [] },
  black_d4: { n: 5, first: [['Nf6', 5, 60]], lines: [] },
  black_other: { n: 0, first: [], lines: [] },
  recent: [{ date: '2026.04.12', event: 'TMM Landesliga', vs: 'Kleissl, Helmut', vs_elo: '2238', color: 'w', score: 0.5, opening: '1.e4 c5 2.Nf3 d6' }],
  accounts: [{ site: 'lichess', user: 'patrik', url: 'https://lichess.org/@/patrik', conf: 'sicher' }],
};

describe('PlayerCardComponent', () => {
  let fixture: ComponentFixture<PlayerCardComponent>;
  let api: jasmine.SpyObj<LeagueApiService>;
  let myGames: jasmine.SpyObj<MyGamesService> & { available: boolean; rookHubUrl: string | null };
  const el = () => fixture.nativeElement as HTMLElement;
  const headings = () => Array.from(el().querySelectorAll('h3')).map(h => h.textContent ?? '');

  let perms: Set<string>;
  let auth: { has: (p: string) => boolean; isLoggedIn: boolean; isAdminLive: boolean };

  beforeAll(() => registerFormatLocaleData());

  beforeEach(async () => {
    perms = new Set();
    auth = { has: (p: string) => perms.has(p), isLoggedIn: false, isAdminLive: false };
    localStorage.removeItem(TREE_FILTER_KEY);
    api = jasmine.createSpyObj<LeagueApiService>('LeagueApiService', ['card', 'pgn', 'recent', 'tree', 'profile', 'playerSuggestions']);
    api.playerSuggestions.and.resolveTo({ items: [] });
    api.card.and.resolveTo(CARD);
    myGames = Object.assign(jasmine.createSpyObj<MyGamesService>('MyGamesService', ['save', 'shareUrl', 'open', 'analyze']),
      { available: false, rookHubUrl: null as string | null });
    TestBed.configureTestingModule({ imports: [PlayerCardComponent],
      providers: [provideTranslateService({ fallbackLang: 'de' }), { provide: LeagueApiService, useValue: api },
        { provide: MyGamesService, useValue: myGames }, { provide: AuthService, useValue: auth }] });
    // die echten deutschen Texte — so zeigt LeagueHub die Karte (e1-rk-prep-card-german)
    await useRealTranslations('de');
    fixture = TestBed.createComponent(PlayerCardComponent);
    fixture.detectChanges();
  });

  afterEach(() => { fixture.componentInstance.close(); localStorage.removeItem(TREE_FILTER_KEY); });

  it('0.730.0: Online-Konten hängen an der FIDE-ID, ohne sie am n-Schlüssel — nie an der Id der Spielervorbereitung', () => {
    const c = fixture.componentInstance;
    expect(c.accountsKey({ fide: '1606921', n: 0 } as never)).toBe('1606921');
    expect(c.accountsKey({ fide: '', key: 'n-0123456789abcd', n: 0 } as never)).toBe('n-0123456789abcd');
    expect(c.accountsKey({ fide: '1606921', key: '4711', n: 0 } as never)).toBe('1606921');
    expect(c.accountsKey({ fide: '', key: '4711', n: 0 } as never)).toBe('');
  });

  it('Karte geschlossen, während eine Partie lädt: auf der nächsten Karte lassen sich Partien öffnen', async () => {
    const c = fixture.componentInstance;
    api.recent.and.returnValue(new Promise(() => undefined));
    await c.open('1606921', null, null, null);
    void c.openGame(c.card()!, 0);
    expect(c.replayLoading()).toBeTrue();
    c.close();
    c.onClosed();
    expect(c.replayLoading()).toBeFalse();
    await c.open('1606921', null, null, null);
    void c.openGame(c.card()!, 0);
    expect(api.recent).toHaveBeenCalledTimes(2);
    await c.open('1606921', null, null, null);   // ohne Schließen neu geöffnet
    expect(c.replayLoading()).toBeFalse();
  });

  it('aus einer Brett-Zeile geöffnet: nur die Farbe an diesem Brett, umschaltbar', async () => {
    await fixture.componentInstance.open('1606921', 'w', 3, null);
    fixture.detectChanges();
    expect(api.card).toHaveBeenCalledWith('1606921', null);
    expect(el().querySelector('.hint')?.textContent).toContain('An Brett 3 spielt Oberschmid mit Weiß');
    expect(headings().some(h => h.startsWith('Mit Weiß'))).toBeTrue();
    expect(headings().some(h => h.startsWith('Mit Schwarz'))).toBeFalse();
    // Namen der Eröffnungen, deutsch notiert
    expect(el().textContent).toContain('1.e4');
    expect(el().textContent).toContain('2.Sf3');

    const both = Array.from(el().querySelectorAll<HTMLButtonElement>('.seg button')).find(b => b.textContent === 'Beide')!;
    both.click();
    fixture.detectChanges();
    expect(headings().some(h => h.startsWith('Mit Weiß'))).toBeTrue();
    expect(headings().some(h => h.startsWith('Mit Schwarz gegen 1.e4'))).toBeTrue();
    // Jeder Abschnitt in einer eigenen Hülle (.sides > .side): die Spielervorbereitung füllt damit ihr Zwei-Spalten-Raster
    // paarweise (d2-rk-prep-wide, z1-rk-prep-spalten) — nicht links Weiß allein und rechts alle Schwarz-Abschnitte.
    expect(Array.from(el().querySelectorAll('.sides > .side')).map(s => s.querySelector('h3')?.textContent?.trim().slice(0, 22)))
      .toEqual(['Mit Weiß (9 Partien)', 'Mit Schwarz gegen 1.e4', 'Mit Schwarz gegen 1.d4']);
    expect(Array.from(el().querySelectorAll('.sides > .side')).every(s => s.querySelectorAll('h3').length === 1)).toBeTrue();
    expect(el().textContent).toContain('Sizilianisch');
    // Bei „Beide" fällt „mit Weiß" weg — der Zusatz klebt trotzdem nicht am Wort.
    expect(headings().some(h => h.replace(/\s+/g, ' ').trim() === 'Letzte Partien – zum Nachspielen anklicken')).toBeTrue();
    // Zahlenspalten der Eröffnungstabellen schmal neben dem Namen (Klasse stats, leaguehub.scss)
    expect(el().querySelectorAll('table.stats').length).toBeGreaterThan(0);
    expect(el().querySelector('table.recent td.opening')?.textContent).toContain('2.Sf3');
  });

  it('Zahlen mit Tausenderpunkt (Kopf, Quellen, PGN-Knopf, Eröffnungen), Quellen beim Namen, unbekannte bleiben', async () => {
    api.card.and.resolveTo({ ...CARD, n: 3115, online: 8530, src: { Mega: 1110, Lumbra: 900, 'Mega+Lumbra': 80, beide: 25, Verein: 1000 },
      white: { n: 2000, first: [['e4', 1282, 57]], lines: [['1.e4 c5', 1001, 50]] } });
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    const parts = Array.from(el().querySelector('.card-meta')!.children);
    const meta = parts[0].textContent!.replace(/\s+/g, ' ');
    expect(meta).toContain('3.115 Partien (2019–2026)');
    // jede Zahl mit geschütztem Leerzeichen an ihrer Quelle (d16-rk-prep-quellen-zahl-umbruch)
    expect(parts[1].textContent!.trim()).toBe('ChessBase-Megabase~1.110, Lumbras GigaBase~900, in beiden~80, Lumbra und chess-results~25, Verein~1.000, online~8.530'.replaceAll('~', '\xa0'));
    // jede Angabe ein eigenes Kind, der Trennpunkt kommt aus .rh-dots
    expect(parts.length).toBe(3);
    expect(parts[2].tagName).toBe('A');
    expect(el().querySelector('.card-meta')!.classList).toContain('rh-dots');
    expect(el().querySelector('.card-meta')!.textContent).not.toMatch(/\s[–·]\s/);
    expect(getComputedStyle(parts[2], '::before').content).toBe('"·"');
    expect(buttonText('3.115')?.textContent).toContain('PGN');
    expect(headings().some(h => h.includes('(2.000 Partien)'))).toBeTrue();
    const stats = Array.from(el().querySelectorAll('table.stats')).map(t => t.textContent!);
    expect(stats[0]).toContain('1.282×');
    expect(stats[1]).toContain('1.001×');
    await useRealTranslations('en');
    fixture.detectChanges();
    expect(el().querySelector('.card-meta')!.textContent).toContain('3,115 games');
    expect(el().querySelector('.card-meta')!.textContent).toContain('ChessBase Megabase\xa01,110');
  });

  it('letzte Partien: unbekanntes Turnier („?“ oder leer) steht nicht da, ein bekanntes schon', async () => {
    const g = CARD.recent![0];
    api.card.and.resolveTo({ ...CARD, recent: [{ ...g, event: '?' }, { ...g, event: '' }, g] });
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    const cells = Array.from(el().querySelectorAll('table.recent tr')).map(r => r.children[1]);
    expect(cells.map(c => !!c.querySelector('br'))).toEqual([false, false, true]);
    expect(cells[0].textContent).not.toContain('?');
    expect(cells[2].textContent).toContain('TMM Landesliga');
  });

  it('Farbpunkt nur bei „Beide“, vor dem Datum statt am Gegner, mit „mit Weiß“/„mit Schwarz“ (d15)', async () => {
    const g = { ...CARD.recent![0], pgn: '' };
    api.card.and.resolveTo({ ...CARD, recent: [g, { ...g, color: 's' }] });
    api.recent.and.resolveTo({ fide: '1606921', games: [g] });
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    const rows = Array.from(el().querySelectorAll('table.recent tr'));
    const dots = rows.map(r => r.children[0].firstElementChild!);
    expect(dots.map(d => d.className)).toEqual(['sq mini w', 'sq mini s']);
    expect(dots.map(d => d.getAttribute('aria-label'))).toEqual(['mit Weiß', 'mit Schwarz']);
    expect(dots.map(d => d.getAttribute('title'))).toEqual(['mit Weiß', 'mit Schwarz']);
    expect(rows.every(r => r.children[1].querySelector('.sq') === null)).toBeTrue();
    // Die Zeile ist ein Knopf mit eigenem Namen: die Farbe muss dort stehen, sonst liest sie niemand vor.
    expect(rows.map(r => r.getAttribute('aria-label')!.split(', ').pop())).toEqual(['mit Weiß', 'mit Schwarz']);
    for (const color of ['w', 's'] as const) {
      fixture.componentInstance.show.set(color);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(el().querySelectorAll('table.recent tr').length).withContext(color).toBeGreaterThan(0);
      expect(el().querySelector('table.recent .sq')).withContext(color).toBeNull();
    }
  });

  it('eine der letzten Partien anklicken spielt sie nach; zurück zur Karte', async () => {
    api.recent.and.resolveTo({ fide: '1606921', games: [{ date: '2026.04.12', vs: 'Kleissl, Helmut', color: 'w',
      pgn: '[White "Oberschmid, Patrik"]\n[Black "Kleissl, Helmut"]\n[Result "1/2-1/2"]\n\n1. e4 c5 2. Nf3 d6 1/2-1/2\n' }] });
    await fixture.componentInstance.open('1606921', null, null, 'TOKEN');
    fixture.detectChanges();
    const entries = history.length;
    (el().querySelector('table.recent tr') as HTMLElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(history.length).toBe(entries);                                          // als Dialog (LeagueHub) kein Verlaufseintrag
    expect(history.state?.rhCardGame).toBeUndefined();
    expect(api.recent).toHaveBeenCalledWith('1606921', 'TOKEN');
    expect(el().querySelector('.replay-head')?.textContent).toContain('Oberschmid, Patrik – Kleissl, Helmut');
    expect(el().querySelector('.replay-moves')?.textContent).toContain('Sf3');
    expect(el().querySelector('table.recent')).toBeNull();                        // statt der Karte
    (Array.from(el().querySelectorAll('button')).find(b => b.textContent?.includes('Zurück zur Karte')) as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el().querySelector('table.recent')).not.toBeNull();
    (el().querySelector('table.recent tr') as HTMLElement).click();              // zweites Mal: ohne neuen Abruf
    await fixture.whenStable();
    expect(api.recent).toHaveBeenCalledTimes(1);
    // Ohne Anmeldung (Teilen-Link) gibt es nichts abzulegen.
    fixture.detectChanges();
    expect(buttonText('Zu meinen Partien')).toBeUndefined();
    expect(buttonText('Partie teilen')).toBeUndefined();
  });

  const PGN = '[White "Oberschmid, Patrik"]\n[Black "Kleissl, Helmut"]\n[Result "1/2-1/2"]\n\n1. e4 c5 2. Nf3 d6 1/2-1/2\n';
  const buttonText = (t: string) => Array.from(el().querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.includes(t));

  async function replayOpen(): Promise<void> {
    myGames.available = true;
    myGames.rookHubUrl = 'https://rookhub.example';
    api.recent.and.resolveTo({ fide: '1606921', games: [{ date: '2026.04.12', vs: 'Kleissl, Helmut', color: 'w', pgn: PGN }] });
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    (el().querySelector('table.recent tr') as HTMLElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('„Zu meinen Partien" legt die Partie in RookHub ab und springt dorthin (Wunsch 2026-09-28)', async () => {
    await replayOpen();
    myGames.save.and.resolveTo(41);
    myGames.open.and.resolveTo();
    buttonText('Zu meinen Partien')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(myGames.save).toHaveBeenCalledWith(PGN);
    expect(myGames.open).toHaveBeenCalledWith(41);
    expect(el().querySelector('.game-note')?.textContent).toContain('Liegt in deinen Partien');
  });

  it('„Analyse" legt ab, stößt die Analyse an und springt auf RookHubs Partieseite (0.663.0)', async () => {
    await replayOpen();
    myGames.save.and.resolveTo(41);
    const order: string[] = [];
    myGames.analyze.and.callFake(async () => { order.push('analyze'); });
    myGames.open.and.callFake(async () => { order.push('open'); });
    buttonText('Analyse')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(myGames.save).toHaveBeenCalledWith(PGN);
    expect(myGames.analyze).toHaveBeenCalledWith(41);
    expect(myGames.open).toHaveBeenCalledWith(41);
    expect(order).toEqual(['analyze', 'open']);                                        // erst anstoßen, dann springen
  });

  it('„Partie teilen" legt einmal ab, zeigt den öffentlichen RookHub-Link und kopiert ihn erst per Klick', async () => {
    await replayOpen();
    myGames.save.and.resolveTo(41);
    myGames.shareUrl.and.resolveTo('https://rookhub.example/g/tok123');
    spyOn(window, 'matchMedia').and.returnValue({ matches: false } as MediaQueryList);   // PC: Zwischenablage
    const clip = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
    buttonText('Partie teilen')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    // Nach den Server-Antworten wird nicht ungefragt geschrieben (Defender-Fehlalarm) — erst der Klick auf „Kopieren“.
    expect(clip).not.toHaveBeenCalled();
    expect(el().querySelector('.game-note')?.textContent).toContain('Link zur Partie: https://rookhub.example/g/tok123');
    (el().querySelector('.game-note button.copy-link') as HTMLButtonElement).click();
    expect(clip).toHaveBeenCalledWith('https://rookhub.example/g/tok123');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el().querySelector('.game-note')?.textContent).toContain('Link kopiert: https://rookhub.example/g/tok123');
    // Zweites Teilen: schon abgelegt, kein zweiter Import.
    buttonText('Partie teilen')!.click();
    await fixture.whenStable();
    expect(myGames.save).toHaveBeenCalledTimes(1);
    expect(myGames.shareUrl).toHaveBeenCalledTimes(2);
  });

  it('eine Partie, die RookHub nicht übernimmt, sagt es — kein Sprung', async () => {
    await replayOpen();
    myGames.save.and.resolveTo(null);
    buttonText('Zu meinen Partien')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(myGames.open).not.toHaveBeenCalled();
    expect(el().querySelector('.game-note.err')?.textContent).toContain('lässt sich nicht übernehmen');
  });

  it('oben nach Farbe gefiltert: die letzten Partien NUR dieser Farbe (vom Server), direkt nachspielbar (0.592.0)', async () => {
    const W = (vs: string) => ({ date: '2025.??.??', vs, color: 'w' as const, event: 'TMM', vs_elo: '', score: 1, opening: '1.d4 d5',
      pgn: `[White "Oberschmid, Patrik"]\n[Black "${vs}"]\n[Result "1-0"]\n\n1. d4 d5 1-0\n` });
    api.recent.and.resolveTo({ fide: '1606921', games: [W('Schwaz'), W('Binder, Moriz')] });
    await fixture.componentInstance.open('1606921', 'w', 3, null);
    fixture.detectChanges();                                                     // Effekt: Farbe gewählt → holen
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.recent).toHaveBeenCalledWith('1606921', null, 'w');
    const rows = () => Array.from(el().querySelectorAll('table.recent tr')).map(r => r.textContent ?? '');
    expect(rows().length).toBe(2);
    expect(rows()[1]).toContain('Binder, Moriz');
    expect(headings().some(h => h.startsWith('Letzte Partien mit Weiß'))).toBeTrue();

    (el().querySelectorAll('table.recent tr')[1] as HTMLElement).click();       // PGN ist schon da — kein zweiter Abruf
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.recent).toHaveBeenCalledTimes(1);
    expect(el().querySelector('.replay-head')?.textContent).toContain('Oberschmid, Patrik – Binder, Moriz');

    (Array.from(el().querySelectorAll('button')).find(b => b.textContent?.includes('Zurück zur Karte')) as HTMLButtonElement).click();
    fixture.detectChanges();
    (Array.from(el().querySelectorAll<HTMLButtonElement>('.seg button')).find(b => b.textContent === 'Beide')!).click();
    fixture.detectChanges();
    expect(rows().length).toBe(1);                                               // die gemischte Liste der Karte
    expect(rows()[0]).toContain('Kleissl, Helmut');
  });

  it('Ladefehler der letzten Partien einer Farbe: Fehlertext statt „keine Partien“, erneuter Wechsel lädt neu (F3-010)', async () => {
    const B = { date: '2025.??.??', vs: 'Binder, Moriz', color: 's' as const, event: 'TMM', vs_elo: '', score: 1, opening: '1.d4 d5',
      pgn: `[White "Binder, Moriz"]\n[Black "Oberschmid, Patrik"]\n[Result "0-1"]\n\n1. d4 d5 0-1\n` };
    api.recent.and.returnValues(Promise.reject(new Error('503')), Promise.resolve({ fide: '1606921', games: [B] }));
    await fixture.componentInstance.open('1606921', 's', 3, null);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el().textContent).toContain('konnten nicht geladen werden');
    expect(el().textContent).not.toContain('Keine Partien mit Schwarz');
    const seg = (label: string) => Array.from(el().querySelectorAll<HTMLButtonElement>('.seg button')).find(b => b.textContent === label)!;
    seg('Beide').click();
    fixture.detectChanges();
    seg('Schwarz').click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.recent).toHaveBeenCalledTimes(2);
    expect(el().textContent).not.toContain('konnten nicht geladen werden');
    expect(Array.from(el().querySelectorAll('table.recent tr')).map(r => r.textContent ?? '')[0]).toContain('Binder, Moriz');
  });

  it('eine Partie, die es nicht mehr gibt, sagt es', async () => {
    api.recent.and.resolveTo({ fide: '1606921', games: [] });
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    (el().querySelector('table.recent tr') as HTMLElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el().querySelector('.err')?.textContent).toContain('nicht mehr da');
  });

  it('aus der Meldeliste (ohne Brett) zeigt beide Farben, Online-Konto mit Vermerk', async () => {
    await fixture.componentInstance.open('1606921', null, null, 'TOKEN');
    fixture.detectChanges();
    expect(api.card).toHaveBeenCalledWith('1606921', 'TOKEN');
    expect(el().querySelector('.hint')).toBeNull();
    expect(headings().some(h => h.startsWith('Mit Schwarz gegen 1.d4'))).toBeTrue();
    expect(el().querySelector('.acc')?.textContent).toContain('Lichess: patrik');
    expect(el().querySelector('.acc .tag-sure')?.textContent).toContain('gesichert');
    expect(el().querySelector('.acc-add')).not.toBeNull();                          // über den Link: nur hinzufügen (0.630.0)
    expect(Array.from(el().querySelectorAll('lh-online-accounts button')).map(x => x.textContent!.trim())).not.toContain('Entfernen');
    // Schwarz gegen andere: ohne Partien kein Abschnitt
    expect(headings().some(h => h.includes('andere'))).toBeFalse();
  });

  it('Verwalter pflegen die Online-Konten; über einen Teilen-Link nur hinzufügen, ohne Bearbeiten (0.605.0 / 0.630.0)', async () => {
    perms.add('league.manage');
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    expect(fixture.componentInstance.canEdit()).toBeTrue();
    expect(el().querySelector('.acc-add')).not.toBeNull();
    // Wunsch 2026-10-01: „Hinzufügen von Online-Accounts soll auch für nicht registrierte User möglich sein".
    await fixture.componentInstance.open('1606921', null, null, 'TOKEN');
    fixture.detectChanges();
    expect(fixture.componentInstance.canEdit()).toBeFalse();
    expect(el().querySelector('.acc-add')).not.toBeNull();
    expect(Array.from(el().querySelectorAll('lh-online-accounts button')).map(b => b.textContent!.trim()))
      .not.toContain('Bearbeiten');
  });

  it('ohne Konto und ohne Recht kein Abschnitt Online-Konten', async () => {
    api.card.and.resolveTo({ ...CARD, accounts: [] });
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    expect(headings().some(h => h.startsWith('Online-Konten'))).toBeFalse();
  });

  it('nur Online-Partien: Eröffnungsbaum ja, Brett-Statistik nein; nach einer Konto-Änderung frisch geladen', async () => {
    perms.add('league.manage');
    const onlineOnly: PlayerCard = { ...CARD, n: 0, online: 42, recent: [], accounts: [{ ...CARD.accounts[0], id: 7, games: 42 }] };
    api.card.and.resolveTo(onlineOnly);
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    expect(el().querySelector('.tree-toggle')).not.toBeNull();
    expect(Array.from(el().querySelectorAll('button')).some(b => b.textContent?.includes('PGN herunterladen'))).toBeFalse();
    expect(headings().some(h => h.startsWith('Mit Weiß'))).toBeFalse();
    api.card.and.resolveTo({ ...onlineOnly, online: 50 });
    await fixture.componentInstance.reloadCard();
    expect(fixture.componentInstance.card()?.online).toBe(50);
    expect(api.card).toHaveBeenCalledTimes(2);
  });

  it('ohne Karte eine klare Meldung', async () => {
    api.card.and.rejectWith(new Error('404'));
    await fixture.componentInstance.open('9', 's', 1, null);
    fixture.detectChanges();
    expect(el().textContent).toContain('Keine Partien gefunden.');
  });

  it('PGN-Download, den der Browser nicht annimmt, sagt es — nicht stumm nichts (F8-006)', async () => {
    api.pgn.and.resolveTo(new Blob(['1. e4 *'], { type: 'application/x-chess-pgn' }));
    spyOn(URL, 'createObjectURL').and.throwError('gesperrt');
    await fixture.componentInstance.download(CARD);
    fixture.detectChanges();
    expect(api.pgn).toHaveBeenCalledWith('1606921', null);
    expect(fixture.componentInstance.error()).toBe('playerCard.pgnError');
    expect(el().textContent).toContain('Die PGN-Datei konnte nicht geladen werden.');
  });

  it('Filter auf der Karte: das Eröffnungsprofil kommt gefiltert vom Server, ohne Filter die gespeicherte Karte (0.617.0)', async () => {
    const view: ProfileView = { fide: '1606921', n: 31, board: 20, online: 11, years: ['2019', '2026'],
      white: { n: 14, first: [['d4', 10, 55], ['e4', 4, 50]], lines: [] },
      black_e4: { n: 9, first: [['c5', 9, 44]], lines: [] }, black_d4: { n: 8, first: [], lines: [] }, black_other: { n: 0, first: [], lines: [] } };
    api.profile.and.resolveTo(view);
    api.card.and.resolveTo({ ...CARD, online: 11, onlineUnsure: 3 });
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    expect(api.profile).not.toHaveBeenCalled();                                     // Vorgabe: gespeicherte Karte
    expect(headings().find(h => h.startsWith('Mit Weiß'))).toContain('(9 Partien)');
    (Array.from(el().querySelectorAll<HTMLButtonElement>('.tree-filter .seg button')).find(b => b.textContent?.trim() === 'Brett + online')!).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.profile).toHaveBeenCalledWith('1606921', null, { source: 'both', speeds: [], years: 10, withUnsure: false });
    expect(headings().find(h => h.startsWith('Mit Weiß'))).toContain('(14 Partien)');
    expect(el().querySelector('.filtered')?.textContent).toContain('Gefiltert: 31 Partien (20 am Brett, 11 online)');
    expect(JSON.parse(localStorage.getItem(TREE_FILTER_KEY)!).source).toBe('both');   // gemerkt, gilt auch für den Baum
    (Array.from(el().querySelectorAll<HTMLButtonElement>('.tree-filter .seg button')).find(b => b.textContent?.trim() === 'Brett')!).click();
    fixture.detectChanges();
    expect(headings().find(h => h.startsWith('Mit Weiß'))).toContain('(9 Partien)');   // zurück: ohne neuen Abruf
    expect(api.profile).toHaveBeenCalledTimes(1);
  });

  it('Zeitraum (1.051.0): öffnet mit den letzten 10 Jahren — ältere Karte gefiltert vom Server, „Alle Jahre" wieder alle', async () => {
    const view: ProfileView = { fide: '1606921', n: 5, board: 5, online: 0, years: ['2017', '2026'],
      white: { n: 3, first: [['d4', 3, 50]], lines: [] }, black_e4: { n: 2, first: [], lines: [] },
      black_d4: { n: 0, first: [], lines: [] }, black_other: { n: 0, first: [], lines: [] } };
    api.profile.and.resolveTo(view);
    localStorage.setItem(TREE_FILTER_KEY, JSON.stringify({ source: 'board', speeds: [], years: null, withUnsure: false }));
    api.card.and.resolveTo({ ...CARD, years: ['1995', '2026'] });
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.filter().years).toBe(10);                          // auch wenn zuletzt „alle“ gewählt war
    expect(api.profile).toHaveBeenCalledWith('1606921', null, { source: 'board', speeds: [], years: 10, withUnsure: false });
    expect(headings().find(h => h.startsWith('Mit Weiß'))).toContain('(3 Partien)');
    const select = el().querySelector('.tree-filter select') as HTMLSelectElement;
    expect(select.value).toBe('10');
    select.value = '';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(fixture.componentInstance.filter().years).toBeNull();
    expect(headings().find(h => h.startsWith('Mit Weiß'))).toContain('(9 Partien)');   // alle Jahre: die ganze Karte
    expect(api.profile).toHaveBeenCalledTimes(1);
  });

  it('Spielervorbereitung ohne Partien im Zeitraum: der Zeitraum bleibt wählbar, sonst wäre die Karte eine Sackgasse', async () => {
    api.card.and.resolveTo({ ...CARD, n: 0, online: 0, years: null, recent: [] });
    fixture.componentRef.setInput('inline', true);
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const select = el().querySelector('.tree-filter select') as HTMLSelectElement;
    expect(select).withContext('Zeitraum-Auswahl').not.toBeNull();
    expect(select.closest('.controls')).withContext('am Handy nicht hinter „Filter ▾“').toBeNull();
    select.value = '';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(fixture.componentInstance.filter().years).toBeNull();
    expect(el().querySelector('.tree-filter')).withContext('alle Jahre: nichts mehr zu wählen').toBeNull();
  });

  it('LeagueHub-Karte ganz ohne Partien: keine Zeitraum-Auswahl', async () => {
    api.card.and.resolveTo({ ...CARD, n: 0, online: 0, years: null, recent: [] });
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el().querySelector('.tree-filter')).toBeNull();
  });

  it('über eine andere Schnittstelle (Spielervorbereitung): Aufrufe über key, ohne FIDE-ID kein FIDE-Link, inline, eigene Notiz', async () => {
    TestBed.resetTestingModule();
    const other = {
      card: jasmine.createSpy('card').and.resolveTo({ ...CARD, fide: '', key: '4711', accounts: [] }),
      profile: jasmine.createSpy('profile'), recent: jasmine.createSpy('recent').and.resolveTo({ fide: '', games: [] }),
      tree: jasmine.createSpy('tree'), pgn: jasmine.createSpy('pgn').and.resolveTo(new Blob(['x'])),
      accountsEditable: false, unsureAllowed: () => false,
    };
    perms.add('league.manage');
    TestBed.configureTestingModule({ imports: [PlayerCardComponent],
      providers: [provideTranslateService({ fallbackLang: 'de' }), { provide: PLAYER_CARD_API, useValue: other },
        { provide: MyGamesService, useValue: myGames }, { provide: AuthService, useValue: { has: (p: string) => perms.has(p) } }] });
    await useRealTranslations('de');
    fixture = TestBed.createComponent(PlayerCardComponent);
    fixture.componentRef.setInput('inline', true);
    fixture.componentRef.setInput('note', 'Quellen: Megabase und Lumbra.');
    fixture.detectChanges();
    const dlg = el().querySelector('dialog')!;
    const modal = spyOn(dlg, 'showModal').and.callThrough();

    await fixture.componentInstance.open('4711', null, null, null);
    fixture.detectChanges();
    expect(other.card).toHaveBeenCalledWith('4711', null);
    expect(modal).not.toHaveBeenCalled();                                      // als Teil der Seite, nicht darüber
    expect(dlg.open).toBeTrue();
    expect(dlg.classList).toContain('inline');
    expect(el().querySelector('.card-meta a')).toBeNull();                     // keine FIDE-ID, kein FIDE-Profil
    expect(el().textContent).toContain('Quellen: Megabase und Lumbra.');
    expect(el().textContent).not.toContain('SK Schwaz');
    expect(fixture.componentInstance.canEdit()).toBeFalse();                   // Konten pflegt nur LeagueHub
    expect(el().querySelector('lh-online-accounts')).toBeNull();               // keine Konten geliefert: nichts Leeres
    dlg.dispatchEvent(new MouseEvent('click', { bubbles: true }));             // Klick „daneben" schließt inline nicht
    expect(dlg.open).toBeTrue();

    (Array.from(el().querySelectorAll<HTMLButtonElement>('.seg button')).find(b => b.textContent === 'Schwarz')!).click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(other.recent).toHaveBeenCalledWith('4711', null, 's');
    await fixture.componentInstance.download((await other.card.calls.mostRecent().returnValue));
    expect(other.pgn).toHaveBeenCalledWith('4711', null);
    expect(api.card).not.toHaveBeenCalled();

    // z1-rk-prep-vorlauf: Farbwahl, Filter und Werkzeuge in EINER Hülle; inline gibt es „Filter ▾", Vorgabe zu.
    const controls = el().querySelector('.controls')!;
    expect(controls.querySelector('.seg')).not.toBeNull();
    expect(controls.querySelector('lh-tree-filter-bar')).not.toBeNull();
    const toggle = controls.querySelector<HTMLButtonElement>('.ctl-toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(controls.classList).not.toContain('open');
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(controls.classList).toContain('open');
    // z2-rk-prep-filter-aktionen: Werkzeuge haben ein eigenes ⋮, unabhängig von „Filter ▾".
    const tools = controls.querySelector<HTMLButtonElement>('.ctl-tools')!;
    expect(tools).not.toBeNull();
    expect(tools.getAttribute('aria-expanded')).toBe('false');
    expect(controls.classList).not.toContain('tools-open');
    tools.click();
    fixture.detectChanges();
    expect(tools.getAttribute('aria-expanded')).toBe('true');
    expect(controls.classList).toContain('tools-open');
  });

  it('LeagueHub (nicht inline): kein „Filter ▾"-Klappknopf', async () => {
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    expect(el().querySelector('.controls .seg')).not.toBeNull();
    expect(el().querySelector('.ctl-toggle')).toBeNull();
    expect(el().querySelector('.ctl-tools')).toBeNull();
  });

  it('LeagueHub: das Token liefert ohne eigenen Eintrag den LeagueApiService', () => {
    expect(TestBed.inject(PLAYER_CARD_API)).toBe(api as unknown as PlayerCardApi);
  });

  it('e1-rk-prep-card-german: in RookHub folgt die Karte der Oberflächensprache — Texte, Notation, Datum, Prozent', async () => {
    await useRealTranslations('en');
    api.card.and.resolveTo({ ...CARD, white: { n: 9, first: [['e4', 7, 57], ['c4', 2, null]], lines: [['1.e4 c5 2.Nf3 d6 3.d4 cxd4', 3, 50]] } });
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    const text = el().textContent!;
    expect(headings().find(h => h.startsWith('With White'))).toContain('(9 games)');
    expect(text).toContain('With Black against 1.e4');
    expect(text).toContain('Sicilian');
    expect(text).toContain('English (1.c4)');
    expect(text).toContain('1.e4 c5 2.Nf3 d6');                                  // englische Figurenbuchstaben
    expect(text).not.toContain('Sf3');
    expect(text).toContain('78%');                                               // 7 von 9, ohne Leerzeichen
    expect(text).toContain('Score 57%');
    expect(el().querySelector('table.recent td.num')?.textContent).toContain('Apr 12, 2026');
    expect(text).toContain('Latest games');
    expect(text).not.toMatch(/Partien|Weiß|Schwarz|Häufigste/);
  });

  it('e1-rk-prep-card-german: LeagueHub (deutsch) bleibt bei S/L/T/D, deutschem Datum und „78 %"', async () => {
    await fixture.componentInstance.open('1606921', null, null, null);
    fixture.detectChanges();
    const text = el().textContent!;
    expect(text).toContain('2.Sf3');
    expect(text).toContain('78 %');
    expect(el().querySelector('table.recent td.num')?.textContent).toContain('12.04.2026');
    expect(text).toContain('Häufigste Zugfolgen');
  });

  describe('Link „📷 Fotos" nur für Admins (0.727.5)', () => {
    const HOST = 'leaguehub.oberschmid.homes';
    const link = () => el().querySelector<HTMLAnchorElement>('a.card-photos');

    it('Admin: der Link ist da', async () => {
      auth.isAdminLive = true;
      await fixture.componentInstance.open('1606921', null, null, null);
      fixture.detectChanges();
      expect(fixture.componentInstance.photosUrl('Oberschmid, Patrik', HOST))
        .toBe('https://ligafotos.oberschmid.homes/#spieler=Oberschmid%2C%20Patrik');
    });

    it('league.view ohne Admin: kein Link, kein Platzhalter', async () => {
      perms.add('league.view');
      perms.add('league.manage');
      await fixture.componentInstance.open('1606921', null, null, null);
      fixture.detectChanges();
      expect(fixture.componentInstance.photosUrl('Oberschmid, Patrik', HOST)).toBeNull();
      expect(link()).toBeNull();
      expect(el().textContent).not.toContain('Fotos');
    });

    it('über einen Teilen-Link nie, auch nicht als Admin', async () => {
      auth.isAdminLive = true;
      await fixture.componentInstance.open('1606921', null, null, 'TOKEN');
      fixture.detectChanges();
      expect(fixture.componentInstance.photosUrl('Oberschmid, Patrik', HOST)).toBeNull();
      expect(link()).toBeNull();
    });
  });

  describe('Trainingslinien (2026-10-07)', () => {
    const toggle = () => Array.from(el().querySelectorAll<HTMLButtonElement>('button.tl-toggle'));
    const offer = () => { (api as unknown as { trainingLines?: unknown }).trainingLines = jasmine.createSpy('trainingLines'); };

    it('angemeldet und mit einer API, die sie anbietet: der Abschnitt ist da', async () => {
      auth.isLoggedIn = true;
      offer();
      await fixture.componentInstance.open('1606921', null, null, null);
      fixture.detectChanges();
      expect(toggle().length).toBe(1);
      expect(toggle()[0].textContent).toContain('Trainingslinien gegen Oberschmid');
    });

    it('über einen Teilen-Link nie, ohne Anmeldung nie, ohne Methode nie', async () => {
      offer();
      auth.isLoggedIn = true;
      await fixture.componentInstance.open('1606921', null, null, 'TOKEN');
      fixture.detectChanges();
      expect(toggle().length).withContext('Teilen-Link').toBe(0);

      auth.isLoggedIn = false;
      await fixture.componentInstance.open('1606921', null, null, null);
      fixture.detectChanges();
      expect(toggle().length).withContext('abgemeldet').toBe(0);

      auth.isLoggedIn = true;
      delete (api as unknown as { trainingLines?: unknown }).trainingLines;
      await fixture.componentInstance.open('1606921', null, null, null);
      fixture.detectChanges();
      expect(toggle().length).withContext('API ohne Trainingslinien').toBe(0);
    });

    it('aus einer Begegnung (Brett bekannt): reicht SEINE Farbe als opponentColor durch, sonst null', async () => {
      auth.isLoggedIn = true;
      offer();
      const tl = () => fixture.debugElement.query(By.directive(TrainingLinesComponent)).componentInstance as TrainingLinesComponent;
      await fixture.componentInstance.open('1606921', 'w', 3, null);
      fixture.detectChanges();
      expect(tl().opponentColor()).toBe('w');
      expect(tl().wanted()).toBe('b');
      await fixture.componentInstance.open('1606921', 's', 2, null);
      fixture.detectChanges();
      expect(tl().wanted()).toBe('w');
      // Farbe ohne Brett (Vereinspartien: seine Farbe in einer alten Partie) ist kein Zusammenhang
      await fixture.componentInstance.open('1606921', 'w', null, null);
      fixture.detectChanges();
      expect(tl().opponentColor()).toBeNull();
    });
  });
});

describe('ligaFotosUrl', () => {
  it('baut auf Prod-Hosts den Link zur Foto-Seite mit dem Spieler', () => {
    expect(ligaFotosUrl('Hess, Max', 'leaguehub.oberschmid.homes'))
      .toBe('https://ligafotos.oberschmid.homes/#spieler=Hess%2C%20Max');
    expect(ligaFotosUrl('Müller, Jörg', 'rookhub.oberschmid.homes'))
      .toBe('https://ligafotos.oberschmid.homes/#spieler=M%C3%BCller%2C%20J%C3%B6rg');
    // Die Foto-Seite zieht nicht mit um.
    for (const host of ['rookhub.org', 'league.rookhub.org'])
      expect(ligaFotosUrl('Hess, Max', host)).withContext(host).toBe('https://ligafotos.oberschmid.homes/#spieler=Hess%2C%20Max');
  });

  it('kein Link auf Dev, lokal, über IP oder ohne Namen', () => {
    expect(ligaFotosUrl('Hess, Max', 'leaguehub-dev.oberschmid.homes')).toBeNull();
    expect(ligaFotosUrl('Hess, Max', 'localhost')).toBeNull();
    expect(ligaFotosUrl('Hess, Max', '10.24.13.6')).toBeNull();
    expect(ligaFotosUrl('  ', 'leaguehub.oberschmid.homes')).toBeNull();
    expect(ligaFotosUrl(null, 'leaguehub.oberschmid.homes')).toBeNull();
  });
});
