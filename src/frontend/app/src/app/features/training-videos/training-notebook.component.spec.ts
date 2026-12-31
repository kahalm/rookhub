import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject, of, throwError } from 'rxjs';
import { RepertoireService } from '../../core/repertoire.service';
import { atWindowWidth } from '../../testing/window-width';
import { TrainingNotebookComponent } from './training-notebook.component';
import { notebookGameKey } from './training-notebook.util';
import { nbNote } from './training-notebook.util.spec';
import { TrainingNotebook, TrainingSearchHit, TrainingVideosService } from './training-videos.service';

const FRENCH = 'rnbqkbnr/ppp2ppp/4p3/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3';

function notebook(): TrainingNotebook {
  return {
    notes: [
      nbNote({ id: 1, lessonId: 2, date: '2026-08-18', category: 'plan', text: 'Gegen das Läuferpaar: halbieren.', rookhubGameId: 9 }),
      nbNote({ id: 2, lessonId: 1, date: '2025-05-20', category: 'plan', text: 'Das Läuferpaar halbieren.', quote: 'halbieren, ja' }),
      nbNote({ id: 3, lessonId: 1, date: '2025-05-20', category: 'eroeffnung', text: 'Gegen Französisch Tarrasch.', gameKind: 'lesson' }),
      nbNote({ id: 4, lessonId: 1, date: '2025-05-20', category: 'endspiel', text: 'Turm hinter den Freibauern.', hasVideo: false }),
    ],
    themes: [{ lessons: 2, noteId: 1, category: 'plan', noteIds: [1, 2] }],
    openings: [{ noteId: 3, fen: FRENCH, segmentId: 11, segmentMove: null,
      repertoire: [{ repertoireId: 5, repertoireName: 'Weiß', chapter: 'Französisch', lineName: 'Tarrasch', gameIndex: 0, ply: 4, moves: ['Nd2', 'Nc3'], sameSide: true }] }],
    hasRepertoire: true,
    repertoireTruncated: false,
  };
}

describe('TrainingNotebookComponent', () => {
  async function render(svc: Partial<TrainingVideosService>) {
    TestBed.configureTestingModule({
      imports: [TrainingNotebookComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: TrainingVideosService, useValue: svc },
        { provide: RepertoireService, useValue: { getPgnText: () => of('') } }],
    });
    const fixture = TestBed.createComponent(TrainingNotebookComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return fixture;
  }

  afterEach(() => TestBed.resetTestingModule());

  it('Filter am Handy: Suchen neben dem Feld, beide Auswahlfelder gleich breit in der nächsten Zeile', async () => {
    const el: HTMLElement = (await render({ notebook: () => of(notebook()) })).nativeElement;
    el.style.display = 'block';
    el.style.width = '390px';
    atWindowWidth(390, () => {
      const [q, btn, kind, game] = ['.q-field', '.nb-search', '.sel:not(.game-sel)', '.game-sel'].map(s => el.querySelector(s)!.getBoundingClientRect());
      expect(btn.top).toBeLessThan(q.bottom);
      expect(kind.top).toBeGreaterThanOrEqual(q.bottom);
      expect(Math.abs(kind.top - game.top)).toBeLessThan(1);
      expect(Math.abs(kind.width - game.width)).toBeLessThan(1);
    });
  });

  it('Notiztexte in lesbarer Zeilenlänge statt über die ganze Seite', async () => {
    const data = notebook();
    data.notes[0].text = 'Das Läuferpaar halbieren. '.repeat(20);
    const el: HTMLElement = (await render({ notebook: () => of(data) })).nativeElement;
    const text = el.querySelector<HTMLElement>('.theme-text')!;
    const page = el.querySelector<HTMLElement>('.theme')!;
    expect(text.offsetWidth).toBeLessThan(page.offsetWidth * 0.75);
  });

  it('zeigt Themen, Eröffnung mit Repertoire-Zug und Reiter je Kategorie mit Anzahl', async () => {
    const fixture = await render({ notebook: () => of(notebook()) });
    const el: HTMLElement = fixture.nativeElement;

    expect(el.querySelectorAll('.theme').length).toBe(1);
    expect(el.querySelector('.theme-text')!.textContent).toContain('Gegen das Läuferpaar');
    expect(el.querySelector('.opening app-chess-board')).not.toBeNull();
    expect(el.querySelector('.opening .to-move')!.textContent).toContain('common.whiteToMove');   // d13-rk-minibrett-koordinaten
    expect(el.querySelector('.rep-moves')!.textContent).toContain('Nd2');
    expect(el.querySelector('.rep-moves')!.textContent).toContain('Nc3');
    expect(el.querySelector('.nb-open-board')!.getAttribute('href')).toContain('/analysis?fen=');
    // 2026-11-29: das Analysebrett nennt oben die Partie der Notiz, darunter die Notiz
    const board = new URL(el.querySelector('.nb-open-board')!.getAttribute('href')!, 'https://x.test');
    expect(board.searchParams.get('title')).toBe('Ich – Gegner');
    expect(board.searchParams.get('sub')).toBe('Gegen Französisch Tarrasch.');

    const chips = Array.from(el.querySelectorAll('.tabs mat-chip-option')).map(c => c.textContent!.trim());
    expect(chips.length).toBe(3);   // eroeffnung, plan, endspiel — in fester Reihenfolge
    expect(chips[1]).toContain('(2)');
    // erster Reiter = Eröffnung; Partie-Link der Lehrpartie führt zur Stunde an der Notizzeit
    const link = el.querySelector('.all .nb-game')!.getAttribute('href')!;
    expect(link).toBe('/training-videos/1?t=600');
  });

  // Durchklicken 31.12.2026: „eigene Partie“ bot auch Lehrpartien an — die Auswahl ergab immer eine leere Liste.
  it('Partieauswahl zeigt nur Partien der gewählten Art und verwirft eine, die nicht dazugehört', async () => {
    const cmp = (await render({ notebook: () => of({ ...notebook(), notes: [
      nbNote({ id: 1, rookhubGameId: 9, gameKind: 'own' }), nbNote({ id: 2, rookhubGameId: 8, gameKind: 'lesson' })] }) })).componentInstance;
    const [own, lesson] = [cmp.data()!.notes[0], cmp.data()!.notes[1]].map(n => notebookGameKey(n)!);
    expect(cmp.games().map(g => g.key).sort()).toEqual([own, lesson].sort());
    cmp.game.set(lesson);
    cmp.setKind('own');
    expect(cmp.games().map(g => g.key)).toEqual([own]);
    expect(cmp.game()).toBeNull();
    cmp.game.set(own);
    cmp.setKind('all');
    expect(cmp.game()).toBe(own);
  });

  it('Suche geleert, während sie noch läuft: ihre Treffer erscheinen nicht mehr', async () => {
    const hits$ = new Subject<{ hits: TrainingSearchHit[]; truncated: boolean }>();
    const fixture = await render({ notebook: () => of(notebook()), searchText: () => hits$ });
    const c = fixture.componentInstance;
    c.query.set('halbieren');
    c.submitSearch();
    expect(c.searching()).toBeTrue();
    c.clearSearch();
    expect(c.searching()).toBeFalse();
    hits$.next({ hits: [], truncated: false });
    expect(c.search()).toBeNull();
  });

  // d13-rk-notizbuch-zu-lang: zuerst 6 Themen und 15 Notizen je Kategorie, der Rest auf Zuruf.
  it('lange Listen gekürzt; „Alle n zeigen“ öffnet, Kategorie-, Filter- und Suchwechsel kürzen wieder', async () => {
    const note = (id: number, category: string) => nbNote({ id, lessonId: id % 2 ? 1 : 2, date: id % 2 ? '2025-05-20' : '2026-08-18', category, text: 'N' + id, hasVideo: false });
    const notes = [...Array.from({ length: 20 }, (_, i) => note(i + 1, 'plan')), ...Array.from({ length: 16 }, (_, i) => note(i + 101, 'endspiel'))];
    const themes = Array.from({ length: 8 }, (_, i) => ({ lessons: 2, noteId: i + 1, category: 'plan', noteIds: [i + 1] }));
    const fixture = await render({ notebook: () => of({ ...notebook(), notes, themes, openings: [] }) });
    const el: HTMLElement = fixture.nativeElement;
    const cmp = fixture.componentInstance;
    const count = (sel: string) => el.querySelectorAll(sel).length;
    const click = async (sel: string) => { (el.querySelector(sel) as HTMLButtonElement).click(); await fixture.whenStable(); };

    expect(count('.theme')).toBe(6);
    await click('.nb-more-themes');
    expect(count('.theme')).toBe(8);
    expect(el.querySelector('.nb-more-themes')).toBeNull();

    expect(count('.all .note')).toBe(15);
    expect(cmp.tabs().map(t => t.count)).toEqual([20, 16]);   // die Reiter nennen die volle Zahl
    await click('.nb-more-notes');
    expect(count('.all .note')).toBe(20);
    expect(el.querySelector('.nb-more-notes')).toBeNull();

    cmp.category.set('endspiel');
    await fixture.whenStable();
    expect(count('.all .note')).toBe(15);
    await click('.nb-more-notes');
    expect(count('.all .note')).toBe(16);
    cmp.search.set({ q: 'x', ids: new Set(notes.map(n => n.id)), truncated: false, error: null });
    await fixture.whenStable();
    expect(count('.all .note')).toBe(15);
  });

  it('„▶ anhören“ klappt den Ausschnitt-Player auf, Rohzitat separat; ohne Video kein Knopf', async () => {
    const fixture = await render({ notebook: () => of(notebook()), accessToken: () => of('tok'), videoUrl: () => '/v' });
    const cmp = fixture.componentInstance;
    cmp.category.set('plan');
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const listen = el.querySelector('.all .nb-listen') as HTMLButtonElement;
    listen.click();
    await fixture.whenStable();
    expect(el.querySelector('.all app-training-clip-player')).not.toBeNull();
    (el.querySelectorAll('.all .nb-quote')[0] as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(el.querySelector('.all .quote')!.textContent).toContain('halbieren, ja');

    cmp.category.set('endspiel');
    await fixture.whenStable();
    expect(el.querySelector('.all .nb-listen')).toBeNull();
  });

  it('Volltextsuche filtert auf die Notiz-Treffer der vorhandenen Suche', async () => {
    const searchText = jasmine.createSpy('searchText').and.returnValue(of({ hits: [
      { kind: 'note', lessonId: 1, date: '2025-05-20', segmentId: null, startSec: 600, fen: null, move: null, text: '', gameLabel: null, category: 'endspiel', sameSide: null, noteId: 4 },
      { kind: 'segment', lessonId: 1, date: '2025-05-20', segmentId: 8, startSec: 600, fen: null, move: null, text: '', gameLabel: null, category: null, sameSide: null },
    ], truncated: false }));
    const fixture = await render({ notebook: () => of(notebook()), searchText });
    const cmp = fixture.componentInstance;
    cmp.query.set('Freibauer');
    cmp.submitSearch();
    await fixture.whenStable();

    expect(searchText).toHaveBeenCalledWith('Freibauer');
    expect(cmp.tabs()).toEqual([{ category: 'endspiel', count: 1 }]);
    expect(cmp.activeCategory()).toBe('endspiel');
    cmp.clearSearch();
    expect(cmp.tabs().length).toBe(3);
  });

  it('Ladefehler zeigt „Erneut versuchen“, nicht den Leerzustand', async () => {
    const fixture = await render({ notebook: () => throwError(() => new Error('x')) });
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector('.empty-state')).toBeNull();
  });

  it('d15: das kleine Vorschaubrett trägt keine Knopfzeile (DESIGN 5.12)', async () => {
    const el: HTMLElement = (await render({ notebook: () => of(notebook()) })).nativeElement;
    expect(el.querySelector('.mini-board app-chess-board')).not.toBeNull();
    expect(el.querySelector('.mini-board app-board-fullscreen-button')).toBeNull();
  });
});
