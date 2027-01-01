import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '@rh/core/auth.service';
import { HandoffService } from '@rh/core/handoff.service';
import { ReportTaskComponent } from './report-task.component';
import { ReportTextComponent } from './report-text.component';
import { SeasonReportPageComponent } from './season-report-page.component';
import { ReportOptions, SeasonReport, SeasonReportApiService, TaskItem, lineText, moveText, pts } from './season-report.models';

// Erfundene Mannschaften und Spieler.
const OPTIONS: ReportOptions = { leagues: [{ tnr: 4711, name: '1. Bundesliga', season: '2026/27', level: 1, teams: ['SK Testdorf'], rounds: 11, played: 2 }],
  defaultTnr: 4711, defaultTeam: 'SK Testdorf' };

const TASK: TaskItem = {
  key: '77:3', clubGameId: 77, round: 1, board: 2, opponent: 'Brunner, Bert', ply: 3,
  fen: 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2', playedSan: 'd6', playedUci: 'd7d6', bestSan: 'Nc6', bestUci: 'b8c6',
  bestLine: ['Nc6', 'd4', 'cxd4'], refutation: ['d4'], accepted: ['b8c6', 'e7e6'], class: 'blunder', evalBefore: '0.00', evalAfter: '-5.00', loss: 39,
};

function report(extra: Partial<SeasonReport> = {}): SeasonReport {
  return {
    tnr: 4711, league: '1. Bundesliga', season: '2026/27', team: 'SK Testdorf', club: 'SK Testdorf', rounds: 11, played: 2, upTo: null,
    standings: [
      { rank: 1, team: 'Bergheim', played: 2, won: 2, drawn: 0, lost: 0, matchPoints: 4, boardPoints: 8, own: false, provisional: false },
      { rank: 2, team: 'SK Testdorf', played: 2, won: 0, drawn: 1, lost: 1, matchPoints: 1, boardPoints: 5.5, own: true, provisional: true },
    ],
    standingsComplete: true,
    matches: [{ round: 1, date: '2026-11-25', opponent: 'Bergheim', home: true, ownPoints: 2.5, oppPoints: 3.5, provisional: false, boards: [
      { number: 1, ownPlayer: 'Ackermann, Anna', ownFide: '1', ownElo: 2400, oppPlayer: 'Brunner, Bert', oppFide: '2', oppElo: 2500, ownWhite: true,
        ownScore: 0.5, resultSource: 'official', forfeit: false, clubGameId: 77, link: 'ok', summary: 'done', hasAnalysis: true, accuracy: 88,
        pgn: '1. e4 c5 1/2-1/2', plies: 2 },
      { number: 2, ownPlayer: 'Clauss, Carl', ownFide: '3', ownElo: 2300, oppPlayer: 'Dorn, Dora', oppFide: '4', oppElo: 2350, ownWhite: false,
        ownScore: 0, resultSource: 'official', forfeit: false, clubGameId: 78, link: 'ok', summary: 'none', hasAnalysis: true, accuracy: 70,
        pgn: '1. d4 d5 1-0', plies: 2 },
    ] }],
    players: [{ key: '1', name: 'Ackermann, Anna', fide: '1', elo: 2400, games: 2, points: 1.5, percent: 75, avgOpp: 2500, performance: 2693,
      expected: 0.72, diff: 0.78, white: { games: 1, points: 0.5 }, black: { games: 1, points: 1 }, boards: [1], accuracy: 88, forfeits: 0, list: [] }],
    moments: [{ key: '78:3', kind: 'error', clubGameId: 78, round: 1, board: 2, player: 'Clauss, Carl', opponent: 'Bergheim', oppPlayer: 'Dorn, Dora',
      ownWhite: false, ownScore: 0, ply: 3, fen: TASK.fen, playedSan: 'd6', bestSan: 'Nc6', bestLine: [], refutation: [], evalBefore: '0.00',
      evalAfter: '-5.00', winBefore: 50, winAfter: 10 }],
    tasks: [{ playerKey: '3', player: 'Clauss, Carl', items: [TASK] }],
    openings: [], outlook: [{ round: 6, date: '2027-03-10', opponent: 'Seewinkel', home: true, oppRank: 4, oppMatchPoints: 6,
      boards: [{ board: 1, oppWhite: false, candidates: [{ name: 'Fink, Franz', fide: '9', elo: 2450, probability: 0.8, profileGames: 300, lines: [],
        vsE4: [{ moves: '1.e4 c5 2.Nf3 d6', games: 40, score: 55 }], vsD4: [] }] }] }],
    gaps: [{ kind: 'unlinked', round: 1, board: 2, clubGameId: 78, text: 'Partie 78 ist Runde 1, Brett 2, aber keinem Brett zugeordnet.' }],
    texts: { internal: { intro: 'Ein **harter** Start.', players: { '1': { text: 'Stark am ersten Brett.' } } }, public: { intro: 'Erzählt.' }, maxims: {} },
    generated: '2026-11-29T12:00:00Z',
    ...extra,
  };
}

describe('SeasonReportPageComponent', () => {
  let fixture: ComponentFixture<SeasonReportPageComponent>;
  let api: jasmine.SpyObj<SeasonReportApiService>;
  let handoff: jasmine.SpyObj<HandoffService>;

  async function create(r = report(), opts = OPTIONS): Promise<HTMLElement> {
    api = jasmine.createSpyObj<SeasonReportApiService>('SeasonReportApiService', ['options', 'report', 'saveTexts', 'deleteTexts']);
    api.options.and.resolveTo(opts);
    api.report.and.resolveTo(r);
    handoff = jasmine.createSpyObj<HandoffService>('HandoffService', ['jumpToRookHub']);
    handoff.jumpToRookHub.and.resolveTo();
    TestBed.configureTestingModule({ imports: [SeasonReportPageComponent], providers: [
      { provide: SeasonReportApiService, useValue: api }, { provide: HandoffService, useValue: handoff },
      { provide: AuthService, useValue: { has: () => true, isLoggedIn: true, isAdmin: false } },
      provideRouter([]), provideTranslateService({ fallbackLang: 'de' })] });
    fixture = TestBed.createComponent(SeasonReportPageComponent);
    (fixture.componentInstance as unknown as { rookHub: string }).rookHub = 'https://rookhub.example';
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('lädt die Vorgabe-Liga und zeigt Tabelle, Partien, Bilanz, Momente, Aufgaben, Ausblick und Lücken (intern)', async () => {
    const el = await create();
    expect(api.report).toHaveBeenCalledWith(4711, 'SK Testdorf', null);
    expect(el.querySelector('.sr-sub')?.textContent).toContain('nach Runde 2 von 11');
    expect(el.querySelector('.sr-table tr.own')?.textContent).toContain('(vorläufig)');
    expect(el.textContent).toContain('Ein harter Start.');
    expect(el.querySelector('lh-report-text .b')?.textContent).toBe('harter');
    expect(el.querySelectorAll('.sr-board').length).toBe(2);
    expect(el.textContent).toContain('2 Partien in der Vereins-Datenbank, 1 mit Zusammenfassung.');
    expect(el.textContent).toContain('Entscheidender Fehler');
    expect(el.textContent).toContain('Gespielt: 2…d6 (0.00 → -5.00). Besser war 2…Sc6.');
    expect(el.querySelector('lh-report-task')).not.toBeNull();
    expect(el.textContent).toContain('Stark am ersten Brett.');
    expect(el.textContent).toContain('Fink, Franz');
    expect(el.textContent).toContain('1.e4 c5 2.Sf3 d6');
    expect(el.querySelector('.sr-gaps')?.textContent).toContain('Partie 78');
  });

  // UI-Sweep 2026-11-30 (d12-l-bericht-elo-klebt-am-namen, -ausblick-elo-prozent-verschmolzen, -zu-lang-en)
  it('Elo mit Abstand, Ausblick „2450 · 80 %“, Sprungleiste, nur die nächste Runde aufgeklappt', async () => {
    const el = await create();
    expect(el.querySelector('.sr-cand .sr-elo')?.textContent).toBe('2450\u00a0·\u00a080\u00a0%');
    expect(el.querySelector('.sr-cand')?.textContent).toContain('Fink, Franz2450');   // Abstand kommt aus .sr-elo (CSS)
    expect(getComputedStyle(el.querySelector('.sr-cand .sr-elo')!).marginLeft).not.toBe('0px');
    const chips = Array.from(el.querySelectorAll('.sr-jump .sr-chip')).map(b => b.textContent?.trim());
    expect(chips).toContain('Tabelle');
    expect(chips).toContain('Ausblick');
    for (const c of chips) expect(c).toBeTruthy();
    const outlook = el.querySelectorAll<HTMLDetailsElement>('details.sr-outlook');
    expect(outlook.length).toBeGreaterThan(0);
    expect(outlook[0].open).toBeTrue();
    const target = el.querySelector('#sr-ausblick') as HTMLElement;
    const scroll = spyOn(target, 'scrollIntoView');
    (Array.from(el.querySelectorAll('.sr-jump .sr-chip')).find(b => b.textContent?.includes('Ausblick')) as HTMLButtonElement).click();
    expect(scroll).toHaveBeenCalled();
  });

  // UI-Sweep 2026-12-13 (d13-l-bericht-kopf-handy-zu-hoch): am Handy Auswahl als eine Zeile mit „Ändern ▾“
  it('Auswahlzeile nennt Saison, Liga, Runde (und Mannschaft bei mehreren); „Ändern ▾“ klappt die Felder auf', async () => {
    const el = await create();
    const sum = () => el.querySelector('.pick-bar .pick-sum')?.textContent?.replace(/\u00a0/g, ' ').trim();
    expect(sum()).toBe('2026/27 · 1. Bundesliga · nach Runde 2 von 11');
    const area = el.querySelector('.pick-area')!, change = el.querySelector('.pick-change') as HTMLButtonElement;
    expect(area.classList).not.toContain('open');
    expect(change.getAttribute('aria-expanded')).toBe('false');
    expect(change.getAttribute('aria-controls')).toBe(area.id);
    change.click();
    await fixture.whenStable();
    expect(area.classList).toContain('open');
    expect(change.getAttribute('aria-expanded')).toBe('true');
    expect(area.querySelectorAll('.sr-pick select').length).toBe(2);   // Liga, Stand nach
  });

  it('„Stand nach“ bleibt auch bei Runde 1 da und bietet jede Runde mit Ergebnis an', async () => {
    const r = report({ played: 1, upTo: 1 });
    r.matches = [r.matches[0], { ...r.matches[0], round: 2, opponent: 'Seewinkel' }];
    const el = await create(r);
    const selects = el.querySelectorAll<HTMLSelectElement>('.sr-pick select');
    expect(selects.length).toBe(2);   // Liga, Stand nach
    expect(Array.from(selects[1].options).map(o => o.textContent?.trim())).toEqual(['Runde 1', 'Runde 2']);
    expect(selects[1].value).toBe('1');
  });

  it('schneller Ligawechsel: nur die Antwort zur letzten Wahl zählt, auch wenn die frühere später kommt oder scheitert', async () => {
    const leagues = [4711, 4712, 4713].map(tnr => ({ ...OPTIONS.leagues[0], tnr, name: `Liga ${tnr}` }));
    await create(report(), { ...OPTIONS, leagues });
    const c = fixture.componentInstance;
    const open: { tnr: number; resolve: (r: SeasonReport) => void; reject: (e: unknown) => void }[] = [];
    api.report.and.callFake(tnr => new Promise<SeasonReport>((resolve, reject) => open.push({ tnr, resolve, reject })));
    c.pickLeague('4712');
    c.pickLeague('4713');
    c.pickLeague('4711');
    await Promise.resolve();
    expect(open.map(o => o.tnr)).toEqual([4712, 4713, 4711]);
    open[2].resolve(report({ tnr: 4711 }));
    open[0].resolve(report({ tnr: 4712 }));
    open[1].reject(new Error('weg'));
    await fixture.whenStable();
    expect(c.tnr()).toBe(4711);
    expect(c.report()?.tnr).toBe(4711);
    expect(c.error()).toBeNull();
  });

  it('Auswahlzeile mit Mannschaft, wenn der Verein mehrere hat', async () => {
    const el = await create(report(), { ...OPTIONS, leagues: [{ ...OPTIONS.leagues[0], teams: ['SK Testdorf', 'SK Testdorf 2'] }] });
    expect(el.querySelector('.pick-sum')?.textContent).toContain('SK Testdorf');
  });

  it('Vorlauf am Handy (390 × 844): Titel + Fassung, Auswahl und Sprungchips höchstens 200 px, auch öffentlich', async () => {
    const el = await create();
    const measure = async (): Promise<number> => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'width:390px;height:844px';
      document.body.appendChild(frame);
      const doc = frame.contentDocument!;
      const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style')).map(n =>
        n instanceof HTMLLinkElement ? `<link rel="stylesheet" href="${n.href}">` : `<style>${n.textContent}</style>`).join('');
      const loaded = new Promise(r => frame.addEventListener('load', r, { once: true }));
      doc.open();
      doc.write(`<!doctype html><html><head>${styles}</head><body><main class="wrap">${el.outerHTML}</main></body></html>`);
      doc.close();
      await loaded;
      const main = doc.querySelector('main')!;
      // Der Rahmen lädt seine Schrift selbst; mit der breiteren Ersatzschrift bricht eine Zeile um (CI 25.12.2026: 224 statt 200 px).
      void main.offsetHeight;
      await doc.fonts.ready;
      const top = main.getBoundingClientRect().top;
      const h = main.querySelector('section.panel')!.getBoundingClientRect().top - top;
      frame.remove();
      return h;
    };
    expect(await measure()).toBeLessThanOrEqual(200);                 // Kopf + Reiter ≈ 135 px, Grenze 338 px
    (Array.from(el.querySelectorAll('.sr-edition button')).find(b => b.textContent?.includes('Öffentlich')) as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(el.querySelector('.sr-sub')?.textContent).toContain('Entwurf, nur für Vereinsmitglieder sichtbar');
    expect(await measure()).toBeLessThanOrEqual(200);
  });

  it('Eröffnungen: Zugfolge nur einmal, „nach Zug 15“ nur mit Bewertung', async () => {
    const game = (id: number, evalCp: number | null) => ({ clubGameId: id, round: 1, board: id, player: 'Ackermann, Anna', oppPlayer: 'Brunner, Bert',
      score: 0.5, evalCp, evalMate: null, moves: [] });
    const row = (key: string, name: string | null) => ({ key, ownWhite: true, eco: null, name, line: '1.e4 c5', games: 2, points: 1, worse: 0,
      items: [game(1, 35), game(2, null)] });
    const el = await create(report({ openings: [row('a', null), row('b', 'Sizilianisch')] }));
    const items = Array.from(el.querySelectorAll('li')).filter(li => li.querySelector(':scope > .b') && li.textContent!.includes('1.e4 c5'));
    expect(items.length).toBe(2);
    expect(items[0].textContent!.match(/1\.e4 c5/g)!.length).toBe(1);
    expect(items[1].querySelector('.b')!.textContent).toContain('Sizilianisch');
    expect(items[1].querySelector('.muted.small')!.textContent).toBe('1.e4 c5');
    const games = Array.from(items[1].querySelectorAll('li')).map(li => li.textContent!.replace(/\s+/g, ' '));
    expect(games[0]).toContain('· nach Zug 15 +0,35');
    expect(games[1]).not.toContain('nach Zug 15');
  });

  it('Ausblick: Brettnummer links vor dem Kandidaten; öffentliche Fassung: Punkt mit Abstand', async () => {
    const el = await create();
    const no = el.querySelector('.sr-fboards .sr-no')!;
    expect(no.getAttribute('aria-label')).toBe('Brett 1');
    expect(no.getBoundingClientRect().right).toBeLessThan(el.querySelector('.sr-fboards .sr-cand')!.getBoundingClientRect().left);
    (Array.from(el.querySelectorAll('.sr-edition button')).find(b => b.textContent?.includes('Öffentlich')) as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(parseFloat(getComputedStyle(el.querySelector('.sr-sub .sr-dot')!).marginLeft)).toBeGreaterThan(2);
  });

  // d16-l-bericht-rundenkopf-trenner-ungleich
  it('Rundenkopf: Runde und Datum in einem Stück, im Ausblick ebenso', async () => {
    const el = await create();
    expect(el.querySelector('.sr-match h3')!.firstElementChild!.textContent).toBe('Runde 1 · 25.11.2026');
    expect(el.querySelector('.sr-outlook h3')!.firstElementChild!.textContent).toBe('Runde 6 · 10.03.2027');
  });

  // d16-l-bericht-oeffentlich-ausblick-leere-aufklapper, d16-l-bericht-spielfrei-als-mannschaft
  it('Ausblick: Aufklapper nur mit Prognose, offen die erste davon; öffentlich einfache Zeilen; spielfrei ohne Gegner und Platz', async () => {
    const base = report().outlook[0];
    const r = report({ outlook: [{ ...base, round: 4, boards: [] }, { ...base, round: 5, opponent: 'spielfrei', oppRank: 10, oppMatchPoints: 0, boards: [] }, base,
      { ...base, round: 7 }] });
    r.matches = [r.matches[0], { ...r.matches[0], round: 2, opponent: 'spielfrei', ownPoints: null, oppPoints: null, boards: [] }];
    const el = await create(r);
    const text = (x: Element) => x.textContent!.replace(/\s+/g, ' ').trim();
    const rows = () => Array.from(el.querySelectorAll('.sr-outlook'));
    expect(rows().map(x => x.tagName)).toEqual(['DIV', 'DIV', 'DETAILS', 'DETAILS']);
    expect(rows().slice(2).map(x => (x as HTMLDetailsElement).open)).toEqual([true, false]);
    expect(text(rows()[1])).toMatch(/^Runde 5 · 10\.03\.2027 ?spielfrei$/);
    const bye = el.querySelectorAll('.sr-match')[1];
    expect(text(bye)).toMatch(/^Runde 2 · 25\.11\.2026 ?spielfrei$/);
    expect(bye.querySelector('ol')).toBeNull();

    (Array.from(el.querySelectorAll('.sr-edition button')).find(b => b.textContent?.includes('Öffentlich')) as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(el.querySelector('details.sr-outlook')).toBeNull();
    expect(rows().length).toBe(4);
    expect(text(rows()[2])).toContain('gegen Seewinkel');
  });

  it('jede Partie: Analyse ohne Engine mit PGN, Zusammenfassung nur wenn fertig — sonst ausgegraut', async () => {
    const el = await create();
    const boards = el.querySelectorAll('.sr-board');
    const first = Array.from(boards[0].querySelectorAll('button')).map(b => b.textContent?.trim());
    expect(first).toEqual(['Analyse ohne Engine', 'Zusammenfassung']);
    expect(boards[1].querySelector('.sr-nosum')?.textContent).toContain('noch nicht da');
    (boards[0].querySelector('button') as HTMLButtonElement).click();
    const path = handoff.jumpToRookHub.calls.mostRecent().args[0] as string;
    expect(path).toContain('analysis?blind=1');
    expect(path).toContain(`game=${encodeURIComponent('/club-games/77')}`);
    expect(decodeURIComponent(path.split('pgn=')[1])).toBe('1. e4 c5 1/2-1/2');
    (boards[0].querySelectorAll('button')[1] as HTMLButtonElement).click();
    expect(handoff.jumpToRookHub.calls.mostRecent().args[0]).toBe('club-games/77/summary');
  });

  it('öffentliche Fassung: eigener Text, keine Aufgaben, keine Vorbereitung, keine Lücken, keine Erwartung', async () => {
    const el = await create();
    (Array.from(el.querySelectorAll('.sr-edition button')).find(b => b.textContent?.includes('Öffentlich')) as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(el.textContent).toContain('Erzählt.');
    expect(el.textContent).not.toContain('Ein harter Start.');
    expect(el.querySelector('lh-report-task')).toBeNull();
    expect(el.textContent).not.toContain('Fink, Franz');
    expect(el.querySelector('.sr-gaps')).toBeNull();
    expect(el.textContent).not.toContain('± Erw.');
    expect(el.textContent).not.toContain('Stark am ersten Brett.');
    expect(el.textContent).not.toContain('Entscheidender Fehler');
    expect(el.textContent).toContain('Wendepunkt');
  });

  it('eigener Titel eines Moments: nur Zug-Token deutsch („Remis", „R4", „Bennet" bleiben)', async () => {
    const r = report();
    r.texts.internal = { ...r.texts.internal, moments: [{ key: '78:3', title: 'Remis nach R4: Bennet findet (23.Nxg6)!', text: 'Der Bauer fiel nach 12...Qxd5+.' }] };
    const el = await create(r);
    const h3 = Array.from(el.querySelectorAll('.sr-moment h3')).map(h => h.textContent);
    expect(h3).toEqual(['Remis nach R4: Bennet findet (23.Sxg6)!']);
    expect(el.querySelector('.sr-moment lh-report-text')!.textContent).toContain('Der Bauer fiel nach 12...Dxd5+.');
  });

  it('Schlüsselmoment: „Brett drehen“ über dem Brett dreht es, sonst kein Knopf in der Zeile', async () => {
    const el = await create();
    const board = el.querySelector('.sr-mboard')!;
    const buttons = board.querySelectorAll('button');
    expect(Array.from(buttons).map(b => b.dataset['testid'])).toEqual(['board-flip']);
    const black = () => board.querySelector('.cg-wrap')!.classList.contains('orientation-black');
    expect(black()).toBeTrue();   // Schwarz ist der eigene Spieler
    buttons[0].click();
    await fixture.whenStable();
    expect(black()).toBeFalse();
  });

  it('ohne Liga mit eigener Mannschaft: Hinweis statt Bericht', async () => {
    const el = await create(report(), { leagues: [], defaultTnr: null, defaultTeam: null });
    expect(el.textContent).toContain('Noch keine Liga mit einer Mannschaft des Vereins.');
    expect(api.report).not.toHaveBeenCalled();
  });

  it('am Handy (390 px) läuft die Seite nicht waagerecht über', async () => {
    const el = await create();
    el.style.display = 'block';
    el.style.width = '390px';
    await fixture.whenStable();
    expect(el.scrollWidth).toBeLessThanOrEqual(390);
  });
});

describe('ReportTaskComponent', () => {
  async function create(): Promise<{ el: HTMLElement; c: ReportTaskComponent; fx: ComponentFixture<ReportTaskComponent> }> {
    TestBed.configureTestingModule({ imports: [ReportTaskComponent], providers: [provideTranslateService({ fallbackLang: 'de' })] });
    const fx = TestBed.createComponent(ReportTaskComponent);
    fx.componentRef.setInput('task', TASK);
    fx.componentRef.setInput('text', { hint: 'Entwickeln!', explanation: 'Nach **d6** fehlt …' });
    fx.componentRef.setInput('maxim', 'Ungedeckte Figuren fallen');
    fx.autoDetectChanges();
    await fx.whenStable();
    return { el: fx.nativeElement as HTMLElement, c: fx.componentInstance, fx };
  }

  it('Partiezug und falscher Zug bleiben offen, gleichwertiger Zug ist richtig; danach Lösung, Erklärung und Merksatz', async () => {
    const { el, c, fx } = await create();
    expect(el.textContent).toContain('Schwarz am Zug · vor 2…d6');
    expect(el.textContent).toContain('Hinweis: Entwickeln!');
    c.onMove({ from: 'd7', to: 'd6', san: 'd6', fen: '' });
    await fx.whenStable();
    expect(el.textContent).toContain('Das war der Partiezug');
    c.onMove({ from: 'a7', to: 'a6', san: 'a6', fen: '' });
    await fx.whenStable();
    expect(el.textContent).toContain('Nicht der gesuchte Zug.');
    c.onMove({ from: 'e7', to: 'e6', san: 'e6', fen: '' });
    await fx.whenStable();
    expect(el.querySelector('.rtask-fb.ok')?.textContent).toContain('Richtig!');
    expect(el.textContent).toContain('Besser: 2…Sc6');
    expect(el.textContent).toContain('Linie: 2… Sc6 3. d4 cxd4');
    expect(el.textContent).toContain('danach 3. d4');
    expect(el.textContent).toContain('Merksatz: Ungedeckte Figuren fallen');
    c.retry();
    await fx.whenStable();
    expect(el.textContent).toContain('Finde den besseren Zug.');
  });

  it('„Brett drehen“ bleibt nach falschem Zug (Brett wird neu gebaut) und nach „Nochmal“', async () => {
    const { el, c, fx } = await create();
    const wrap = () => el.querySelector('.rtask-board .cg-wrap')!;
    expect(wrap().classList).toContain('orientation-black');
    (el.querySelector('[data-testid="board-flip"]') as HTMLButtonElement).click();
    await fx.whenStable();
    const first = wrap();
    expect(first.classList).toContain('orientation-white');
    c.onMove({ from: 'a7', to: 'a6', san: 'a6', fen: '' });
    await fx.whenStable();
    expect(wrap()).not.toBe(first);
    expect(wrap().classList).toContain('orientation-white');
    c.reveal();
    c.retry();
    await fx.whenStable();
    expect(wrap().classList).toContain('orientation-white');
    (el.querySelector('[data-testid="board-flip"]') as HTMLButtonElement).click();
    await fx.whenStable();
    expect(wrap().classList).toContain('orientation-black');
  });
});

// 2026-11-29: hochgeladene Texte gingen Wort für Wort durch die Zugfolgen-Umstellung („Bauer" → „Lauer", „R4" → „T4").
describe('Saisonbericht-Texte: nur Zug-Token werden deutsch', () => {
  const PROSE = 'Nach 12.Nf3 Bxd5 13.Rxd5 hielt der Bauer; (23.Nxg6) wäre Remis gewesen, …mit 31...Qc1+ und O-O. '
    + 'Bennet hatte in R4 kaum Restbedenkzeit.';
  const DE = 'Nach 12.Sf3 Lxd5 13.Txd5 hielt der Bauer; (23.Sxg6) wäre Remis gewesen, …mit 31...Dc1+ und O-O. '
    + 'Bennet hatte in R4 kaum Restbedenkzeit.';

  it('Markdown-Text: Prosa bleibt, Züge auch nach „(“ deutsch, Code bleibt englisch', async () => {
    TestBed.configureTestingModule({ imports: [ReportTextComponent] });
    const fx = TestBed.createComponent(ReportTextComponent);
    fx.componentRef.setInput('markdown', `${PROSE}\n\n- **Nbd7** statt \u2060Bauer\n\nCode: \`Nf3\``);
    fx.autoDetectChanges();
    await fx.whenStable();
    const el = fx.nativeElement as HTMLElement;
    expect(el.querySelector('p')!.textContent).toBe(DE);
    expect(el.querySelector('li')!.textContent).toBe('Sbd7 statt \u2060Bauer');
    expect(el.textContent).toContain('Code: Nf3');
  });

  it('Hinweis der Aufgabe: nur Zug-Token', async () => {
    TestBed.configureTestingModule({ imports: [ReportTaskComponent], providers: [provideTranslateService({ fallbackLang: 'de' })] });
    const fx = TestBed.createComponent(ReportTaskComponent);
    fx.componentRef.setInput('task', TASK);
    fx.componentRef.setInput('text', { hint: PROSE });
    fx.autoDetectChanges();
    await fx.whenStable();
    expect((fx.nativeElement as HTMLElement).querySelector('.rtask-hint')!.textContent).toBe(`Hinweis: ${DE}`);

  });
});

describe('Saisonbericht-Formate', () => {
  it('Punkte, Züge und Linien deutsch', () => {
    expect([pts(0), pts(0.5), pts(2.5), pts(3), pts(null)]).toEqual(['0', '½', '2½', '3', '–']);
    expect(moveText(TASK.fen, 'Nc6')).toBe('2…Sc6');
    expect(moveText('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'Nf3')).toBe('1.Sf3');
    expect(lineText(TASK.fen, ['Nc6', 'Bb5'])).toBe('2… Sc6 3. Lb5');
  });
});
