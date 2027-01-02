import { Component } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { useRealTranslations } from '../../testing/real-translations';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { of, Subject, throwError } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { HandoffService } from '../../core/handoff.service';
import { SnackbarService } from '../../core/snackbar.service';
import { GamesService } from '../games/games.service';
import { AnalysisGameActionsComponent } from './analysis-game-actions.component';
import { GameDialogResult } from './analysis-game-dialog.component';
import { GameDetails } from './analysis-game-pgn';
import { AnalysisNode, createRoot, mainline, parsePgnTree, playSan } from './analysis-tree';
import { gameClockTimes } from './analysis-clock-times';
import { LineStudyService, lineStudyKey } from './line-study.service';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const DETAILS: GameDetails = { white: 'A', black: 'B', result: '1-0', date: '', event: '', round: '' };

@Component({
  standalone: true,
  imports: [AnalysisGameActionsComponent, MatButtonModule],
  template: '<app-analysis-game-actions [root]="root"><button gameAction mat-stroked-button>PGN laden</button></app-analysis-game-actions>',
})
class HostComponent { root = createRoot(START); }

describe('AnalysisGameActionsComponent', () => {
  let opened: Subject<GameDialogResult | undefined>;
  let dialog: { open: jasmine.Spy };
  let games: { importPgn: jasmine.Spy };
  let studies: { merge: jasmine.Spy };
  let snackbar: { show: jasmine.Spy; warn: jasmine.Spy };
  let handoff: { leagueHubUrl: string | null; jumpToLeagueHub: jasmine.Spy };
  let onAction: Subject<void>;

  function setup(opts: { loggedIn?: boolean; contribute?: boolean; root?: AnalysisNode; clubEntry?: boolean; clubInMenu?: boolean } = {}) {
    TestBed.configureTestingModule({
      imports: [AnalysisGameActionsComponent],
      providers: [provideTranslateService(), provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: AuthService, useValue: { isLoggedIn: opts.loggedIn ?? true, has: (p: string) => p === 'league.contribute' && (opts.contribute ?? false) } },
        { provide: HandoffService, useValue: handoff },
        { provide: GamesService, useValue: games },
        { provide: LineStudyService, useValue: studies },
        { provide: MatDialog, useValue: dialog },
        { provide: SnackbarService, useValue: snackbar },
      ],
    });
    const fixture = TestBed.createComponent(AnalysisGameActionsComponent);
    let root = opts.root;
    if (!root) { root = createRoot(START); playSan(root, 'e4'); }
    fixture.componentRef.setInput('root', root);
    fixture.componentRef.setInput('clubEntry', opts.clubEntry ?? false);
    fixture.componentRef.setInput('clubInMenu', opts.clubInMenu ?? false);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, http: TestBed.inject(HttpTestingController) };
  }

  const labels = (el: HTMLElement) => Array.from(el.querySelectorAll('button')).map(b => b.textContent!.trim());

  beforeEach(() => {
    opened = new Subject();
    dialog = { open: jasmine.createSpy('open').and.callFake(() => ({ afterClosed: () => opened })) };
    games = { importPgn: jasmine.createSpy('importPgn').and.returnValue(of({ imported: 1, duplicates: 0, truncated: false, ids: [9], failed: [] })) };
    studies = { merge: jasmine.createSpy('merge').and.returnValue(of(null)) };
    onAction = new Subject();
    snackbar = { show: jasmine.createSpy('show').and.returnValue({ onAction: () => onAction }), warn: jasmine.createSpy('warn') };
    handoff = { leagueHubUrl: 'https://leaguehub.example', jumpToLeagueHub: jasmine.createSpy('jump').and.resolveTo() };
  });

  it('Gast: nur Herunterladen', () => {
    const { el } = setup({ loggedIn: false });
    expect(labels(el).length).toBe(1);
    expect(labels(el)[0]).toContain('common.downloadPgn');
  });

  it('angemeldet ohne Recht: Herunterladen und Speichern, kein Verein', () => {
    const { el } = setup();
    expect(labels(el).some(l => l.includes('gameActions.save'))).toBeTrue();
    expect(labels(el).some(l => l.includes('gameActions.club'))).toBeFalse();
  });

  it('mit league.contribute: Vereinsdatenbank sichtbar, ohne LeagueHub nicht', () => {
    expect(labels(setup({ contribute: true }).el).some(l => l.includes('gameActions.club'))).toBeTrue();
    TestBed.resetTestingModule();
    handoff.leagueHubUrl = null;
    expect(labels(setup({ contribute: true }).el).some(l => l.includes('gameActions.club'))).toBeFalse();
  });

  it('leerer Baum: Knöpfe gesperrt mit Begründung', () => {
    const { el } = setup({ root: createRoot(START) });
    expect(el.querySelector('button')!.disabled).toBeTrue();
    expect(el.textContent).toContain('analysis.gameActions.needMoves');
  });

  it('aus abweichender Stellung: Vereinsdatenbank gesperrt, Begründung', () => {
    const root = createRoot('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
    playSan(root, 'e4');
    const { el } = setup({ contribute: true, root });
    const club = Array.from(el.querySelectorAll('button')).find(b => b.textContent!.includes('gameActions.club'))!;
    expect(club.disabled).toBeTrue();
    expect(el.textContent).toContain('analysis.gameActions.clubNeedsStart');
  });

  it('clubInMenu (Analyseraum): Vereinsdatenbank nur im ⋮-Menü, gesperrt mit Grund (d15-rk-raum-vier-ausgabeknoepfe)', async () => {
    const root = createRoot('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
    playSan(root, 'e4');
    const { fixture, el } = setup({ contribute: true, clubInMenu: true, root });
    expect(el.textContent).not.toContain('gameActions.club');
    expect(el.querySelectorAll('.mat-mdc-outlined-button').length).toBe(2);
    const more = el.querySelector('.more-btn') as HTMLButtonElement;
    expect(more.getAttribute('aria-label')).toBe('common.moreActions');
    more.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const item = document.querySelector('.mat-mdc-menu-item.club-item') as HTMLButtonElement;
    expect(item.textContent).toContain('analysis.gameActions.club');
    expect(item.disabled).toBeTrue();
    expect(item.querySelector('.why')!.textContent).toContain('clubNeedsStart');
  });

  it('clubInMenu: ⋮ bleibt auch in schmaler Karte in der Zeile von „Speichern“ (d16-rk-raum-sichern-menue-allein)', async () => {
    const { fixture, el } = setup({ contribute: true, clubInMenu: true });
    await useRealTranslations('de');
    document.body.appendChild(el);
    try {
      for (const width of [260, 320, 400, 600]) {
        el.style.cssText = `display:block;width:${width}px`;
        fixture.detectChanges();
        const save = Array.from(el.querySelectorAll('.mat-mdc-outlined-button')).at(-1)!.getBoundingClientRect();
        const more = el.querySelector('.more-btn')!.getBoundingClientRect();
        expect((more.top + more.bottom) / 2).withContext(`${width} px`).toBeCloseTo((save.top + save.bottom) / 2, 0);
        expect(more.right).withContext(`${width} px`).toBeLessThanOrEqual(el.getBoundingClientRect().right + 0.5);
      }
    } finally { el.remove(); }
  });

  it('„In die Vereins-Datenbank“ trägt überall das Datenbank-Symbol, nicht die Gruppe (d16)', () => {
    for (const opts of [{}, { clubEntry: true }, { clubInMenu: true }]) {
      const { fixture, el } = setup({ contribute: true, ...opts });
      el.querySelector<HTMLButtonElement>('.more-btn')?.click();
      fixture.detectChanges();
      const scope = 'clubInMenu' in opts ? document.querySelector('.club-item')! : el;
      const icons = Array.from(scope.querySelectorAll('mat-icon'), i => i.textContent);
      expect(icons).withContext(JSON.stringify(opts)).toContain('storage');
      expect(icons).not.toContain('groups');
      TestBed.resetTestingModule();
    }
  });

  // d16-rk-analyse-pgn-laden-allein: die Aktionen waren EIN Kasten neben „PGN laden“ und brachen als Ganzes um.
  it('ein eingereihter Knopf bricht mit den übrigen um, nicht allein', async () => {
    setup({ contribute: true });
    const fixture = TestBed.createComponent(HostComponent);
    await useRealTranslations('de');
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    host.style.cssText = 'display:block;width:590px';
    document.body.appendChild(host);
    try {
      const tops = Array.from(host.querySelectorAll('button'), b => b.getBoundingClientRect().top);
      expect(tops.length).toBe(4);
      expect(tops[1]).withContext('PGN herunterladen neben PGN laden').toBe(tops[0]);
    } finally { host.remove(); }
  });

  it('Aufrufmodus aus LeagueHub stellt die Übernahme nach vorn', () => {
    const { el } = setup({ contribute: true, clubEntry: true });
    expect(labels(el)[0]).toContain('gameActions.club');
    expect(el.querySelector('.entry')!.textContent).toContain('entryHint');
  });

  it('Speichern: Hauptlinie an den Import, Link zur Partie', async () => {
    const root = createRoot(START);
    const e4 = playSan(root, 'e4')!;
    playSan(root, 'd4');
    expect(e4).toBeTruthy();
    const { fixture } = setup({ root });
    const run = fixture.componentInstance.run('save');
    opened.next({ details: DETAILS, clubId: null });
    opened.complete();
    await run;
    expect(games.importPgn.calls.mostRecent().args[0]).not.toContain('d4');
    expect(snackbar.show).toHaveBeenCalled();
    expect(snackbar.show.calls.mostRecent().args[0]).toContain('saved');
  });

  it('Speichern und Herunterladen nehmen die Uhren der geladenen Partie mit (1.080.0), aber keine Zeit je Zug [%emt] (1.132.1)', async () => {
    const pgn = '1. e4 {[%clk 1:31:00]} e5 {[%clk 1:24:00]} 2. Nf3 {[%clk 1:30:30]} *';
    const parsed = parsePgnTree(pgn)!;
    const { fixture } = setup({ root: parsed.root });
    fixture.componentRef.setInput('clockTimes', gameClockTimes(pgn, parsed.root, mainline(parsed.root)));
    const run = fixture.componentInstance.run('save');
    opened.next({ details: DETAILS, clubId: null });
    opened.complete();
    await run;
    const out: string = games.importPgn.calls.mostRecent().args[0];
    expect(out).toContain('1. e4 {[%clk 1:31:00]} e5 {[%clk 1:24:00]} 2. Nf3 {[%clk 1:30:30]} 1-0');
    expect(out).not.toContain('[%emt');
  });

  it('Duplikat wird als solches gemeldet', async () => {
    games.importPgn.and.returnValue(of({ imported: 0, duplicates: 1, truncated: false, ids: [3], failed: [] }));
    const { fixture } = setup();
    const run = fixture.componentInstance.run('save');
    opened.next({ details: DETAILS, clubId: null });
    opened.complete();
    await run;
    expect(snackbar.show.calls.mostRecent().args[0]).toContain('duplicate');
    expect(studies.merge).toHaveBeenCalledTimes(1);   // auch dann kommt die Analyse zur vorhandenen Partie
  });

  it('Speichern legt Varianten, Symbole und Kommentare an der Partie ab', async () => {
    const root = createRoot(START);
    root.comment = 'Plan';
    const e4 = playSan(root, 'e4')!;
    e4.glyph = '!';
    playSan(root, 'd4')!.comment = 'auch gut';
    const { fixture } = setup({ root });
    fixture.componentRef.setInput('shapes', new Map([[e4, [{ o: 'e4', color: 'G' }]]]));
    const run = fixture.componentInstance.run('save');
    opened.next({ details: DETAILS, clubId: null });
    opened.complete();
    await run;
    const sent = studies.merge.calls.mostRecent().args[0];
    expect(sent.tree).toEqual({ c: 'Plan', n: [{ p: -1, u: 'e2e4', g: '!', c: '[%csl Ge4]' }, { p: -1, u: 'd2d4', c: 'auch gut' }] });
    expect(sent.title).toBe('A – B');
    // Unter dieser Kennung sucht das Analysebrett, wenn man die gespeicherte Partie öffnet.
    const reopened = parsePgnTree(games.importPgn.calls.mostRecent().args[0])!;
    expect(lineStudyKey(reopened.root.fen, mainline(reopened.root).map(n => n.uci))).toBe(lineStudyKey(sent.startFen, ['e2e4']));
  });

  it('Partie gespeichert, Analyse nicht: das wird gesagt', async () => {
    studies.merge.and.returnValue(throwError(() => ({ error: { message: 'voll' } })));
    const { fixture } = setup();
    const run = fixture.componentInstance.run('save');
    opened.next({ details: DETAILS, clubId: null });
    opened.complete();
    await run;
    expect(snackbar.show).not.toHaveBeenCalled();
    expect(snackbar.warn.calls.mostRecent().args[0]).toBe('analysis.gameActions.analysisLost voll');
  });

  it('Vereinsdatenbank: Entwurf mit Verein, Sprung nur mit Nummer', async () => {
    const { fixture, http } = setup({ contribute: true });
    fixture.componentRef.setInput('clubId', 2);
    const run = fixture.componentInstance.run('club');
    http.expectOne('/api/league/me').flush({ clubs: [{ id: 1, name: 'X' }, { id: 2, name: 'Y' }], current: 1 });
    await Promise.resolve(); await Promise.resolve();
    expect(dialog.open.calls.mostRecent().args[1].data.clubId).toBe(2);
    opened.next({ details: DETAILS, clubId: 2 });
    opened.complete();
    await new Promise(r => setTimeout(r));
    const req = http.expectOne(r => r.url === '/api/league/club/drafts' && r.params.get('club') === '2');
    expect(req.request.body.source).toBe('rookhub');
    expect(req.request.body.pgn).toContain('[White "A"]');
    req.flush({ id: 77 });
    await run;
    expect(handoff.jumpToLeagueHub).toHaveBeenCalledOnceWith('verein/neu?entwurf=77&club=2');
    expect(handoff.jumpToLeagueHub.calls.mostRecent().args[0]).not.toContain('e4');
  });

  it('Deckel der offenen Listen wird gesagt', async () => {
    const { fixture, http } = setup({ contribute: true });
    const run = fixture.componentInstance.run('club');
    http.expectOne('/api/league/me').flush({ clubs: [{ id: 1, name: 'X' }], current: 1 });
    await Promise.resolve(); await Promise.resolve();
    opened.next({ details: DETAILS, clubId: 1 });
    opened.complete();
    await new Promise(r => setTimeout(r));
    http.expectOne(r => r.url === '/api/league/club/drafts').flush({ reason: 'tooManyDrafts' }, { status: 400, statusText: 'Bad' });
    await run;
    expect(snackbar.warn.calls.mostRecent().args[0]).toContain('tooManyDrafts');
    expect(handoff.jumpToLeagueHub).not.toHaveBeenCalled();
  });
});
