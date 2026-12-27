import { Component, input, output, signal } from '@angular/core';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { MergedTreeMove, MergedTreeRepertoire, RepertoireScope, RepertoireService } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { ViewStateService } from '../../../core/view-state.service';
import { ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import { PositionRepertoiresComponent } from '../position-repertoires.component';
import { RepertoireExplorerService } from '../repertoire-explorer.service';
import { RepertoireShareService } from '../share/repertoire-share.service';
import { MergedTreeComponent } from './merged-tree.component';
import { MergedTreeSelectDialogData } from './merged-tree-select-dialog.component';
import { PositionCommentsComponent } from './position-comments.component';
import { TREE_NARROW } from './tree-frame';

@Component({ selector: 'app-chess-board', standalone: true, template: '' })
class FakeBoardComponent {
  readonly fen = input(''); readonly lastMove = input<unknown>(); readonly flipped = input(false); readonly playable = input(false);
  readonly arrows = input<unknown[]>([]); readonly fullscreenMode = input('board');
  readonly fullscreenChange = output<boolean>(); readonly userMove = output<unknown>();
  resync(): void { /* nichts */ }
}
@Component({ selector: 'app-position-repertoires', standalone: true, template: '' })
class FakeLinesComponent {
  readonly appearance = input(''); readonly labelKey = input(''); readonly fen = input(''); readonly scope = input<unknown>(null); readonly embedded = input(false);
}
@Component({ selector: 'app-position-comments', standalone: true, template: '' })
class FakeCommentsComponent { readonly fen = input(''); readonly scope = input<unknown>(null); readonly embedded = input(false); readonly lazy = input(false); }

const mv = (san: string, uci: string): MergedTreeMove =>
  ({ san, uci, lineCount: 1, transposition: false, variationOnly: false, own: false, ownFile: false, repertoires: [{ id: 2, lineCount: 1, transposition: false }] });

/** Baum eines einzelnen Repertoires, `?only=2` (#70). Repertoire 1 ist das Schreibziel für Weiß, 3 ist geteilt. */
describe('MergedTreeComponent: nur ein Repertoire', () => {
  const SAVED = { color: 'b', include: [3], exclude: [1] };
  const PGN = '[Event "R"]\n[White "Linie A"]\n\n1. e4 c5 2. Nf3 *\n\n[Event "R"]\n[White "Linie B"]\n\n1. d4 d5 *\n';
  let harness: RouterTestingHarness, page: MergedTreeComponent;
  let mergedTree: jasmine.Spy, save: jasmine.Spy, open: jasmine.Spy, getPgnText: jasmine.Spy, copyPgn: jasmine.Spy, saveOwnLine: jasmine.Spy;

  function setup(query: string): void {
    /** Wie der Server: `only` geht allem vor, sonst zählt das Schreibziel immer mit. */
    const reps = (s: RepertoireScope): MergedTreeRepertoire[] => [1, 2, 3].map(id => ({
      id, name: `Rep ${id}`, shared: id === 3, prep: false, pending: false, mainlineCount: 1, writeTarget: id === 1 ? 'w' : 'none',
      selected: s.only ? s.only.includes(id) : id === 1 || (id === 3 ? s.include.includes(id) : !s.exclude.includes(id)),
    }));
    mergedTree = jasmine.createSpy('mergedTree').and.callFake((fen: string, s: RepertoireScope) =>
      of({ known: true, moves: fen.includes('PPPPPPPP') ? [mv('e4', 'e2e4'), mv('d4', 'd2d4')] : fen.includes(' b ') ? [mv('c5', 'c7c5')] : [], repertoires: reps(s) }));
    save = jasmine.createSpy('save').and.returnValue(of(true));
    open = jasmine.createSpy('open');
    getPgnText = jasmine.createSpy('getPgnText').and.returnValue(of(PGN));
    copyPgn = jasmine.createSpy('copyPgn');
    saveOwnLine = jasmine.createSpy('saveOwnLine').and.returnValue(of({ result: 'added', lineKey: 'k' }));
    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(), provideTranslateService(), provideRouter([{ path: 'repertoires/tree', component: MergedTreeComponent }]),
        { provide: TREE_NARROW, useValue: signal(false) },
        { provide: AuthService, useValue: { has: () => false } },
        { provide: ViewStateService, useValue: { get: () => of(SAVED), save } },
        { provide: SnackbarService, useValue: { quick: () => undefined, warn: () => undefined, info: () => undefined } },
        { provide: RepertoireShareService, useValue: { copyPgn } },
        { provide: RepertoireService, useValue: { mergedTree, getPgnText, saveOwnLine, ownLineNote: () => of({}),
          positionComments: () => of({ pendingRepertoires: 0, truncated: false, comments: [], marks: [] }) } },
        { provide: RepertoireExplorerService, useValue: {
          sources: () => of({ online: true, local: false, localRatings: [], localSpeeds: [] }),
          effectiveSettings: () => of({ source: 'local', database: 'masters', ratings: [], speeds: [], thresholdPercent: 1 }),
          position: () => of({ status: 'ok', total: 0, moves: [] }), recentPosition: () => of({ status: 'rateLimited', total: 0, moves: [] }),
        } },
      ],
    });
    TestBed.overrideComponent(MergedTreeComponent, {
      remove: { imports: [ChessBoardComponent, PositionRepertoiresComponent, PositionCommentsComponent] },
      add: { imports: [FakeBoardComponent, FakeLinesComponent, FakeCommentsComponent], providers: [{ provide: MatDialog, useValue: { open } }] },
    });
    RouterTestingHarness.create().then(h => (harness = h));
    tick();
    go(query);
  }
  function go(query: string): void {
    harness.navigateByUrl('/repertoires/tree' + query, MergedTreeComponent).then(c => (page = c));
    settle();
  }
  function settle(): void { for (let i = 0; i < 3; i++) { tick(500); harness.detectChanges(); } }
  const el = () => harness.routeNativeElement as HTMLElement;
  const url = () => TestBed.inject(Router).url;
  const asked = () => mergedTree.calls.mostRecent().args[1] as RepertoireScope;
  const choose = (...ids: number[]) => { open.and.returnValue({ afterClosed: () => of(new Set(ids)) }); page.chooseRepertoires(); settle(); };

  it('zeigt nur dieses, auch ohne das Schreibziel; Überschrift und „Zurück“ gehören zum Repertoire', fakeAsync(() => {
    setup('?only=2&color=w');
    expect(asked().only).toEqual([2]);
    expect(asked().color).toBe('w');
    expect([...page.selectedIds()]).toEqual([2]);
    expect(el().querySelector('h1.only')!.getAttribute('title')).toBe('Rep 2');
    expect(el().querySelector('.back-link')!.getAttribute('href')).toBe('/repertoires/2');
    page.play('e4'); settle();
    expect(url()).toBe('/repertoires/tree?only=2&color=w&moves=e4');
  }));

  it('dazunehmen und Farbe wechseln stehen in der Adresse, gespeichert wird nichts', fakeAsync(() => {
    setup('?only=2&color=w');
    choose(3, 2);
    const data = open.calls.mostRecent().args[1].data as MergedTreeSelectDialogData;
    expect([data.fixed, data.writeTarget]).withContext('fest ist dieses Repertoire, nicht das Schreibziel').toEqual([2, 1]);
    expect(asked().only).toEqual([2, 3]);
    expect(url()).toContain('only=2,3');
    page.setColor('b'); settle();
    expect(asked()).toEqual(jasmine.objectContaining({ color: 'b', only: [2, 3] }));
    expect(save).not.toHaveBeenCalled();
  }));

  it('ein Spieler wird gemerkt, Farbe und Auswahl des Gesamtbaums bleiben dabei stehen', fakeAsync(() => {
    setup('?only=2&color=w');
    const player = { id: 7, name: 'Muster, Kim', allYears: false, role: 'opponent' as const };
    page.setPlayer(player); settle();
    expect(save).toHaveBeenCalledOnceWith('repertoire.mergedTree', { ...SAVED, player });
  }));

  it('der Link „Gesamtbaum“ aus dem Menü führt aus der Vorauswahl hinaus, auf die gespeicherte Auswahl', fakeAsync(() => {
    setup('?only=2&color=w&moves=e4');
    go('');
    expect(asked().only).toBeUndefined();
    expect(asked()).toEqual(jasmine.objectContaining(SAVED));
    expect(page.origin()).toBeNull();
    expect(el().querySelector('.back-link')!.getAttribute('href')).toBe('/repertoires');
    expect(url()).not.toContain('only');
  }));

  it('gespeichert wird ins Schreibziel, danach zählt es hier mit', fakeAsync(() => {
    setup('?only=2&color=w&moves=e4');
    page.onBoardMove({ from: 'a7', to: 'a6', san: 'a6', fen: '' }); settle();
    page.saveDraft(); settle();
    expect(saveOwnLine).toHaveBeenCalledOnceWith(1, { moves: ['e4', 'a6'], color: 'w' });
    expect(asked().only).toEqual([2, 1]);
    expect(url()).toContain('only=2,1');
  }));

  it('Training behält die Vorauswahl', fakeAsync(() => {
    setup('?only=2&color=w');
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    page.train('positions');
    page.train('lines');
    expect(navigate.calls.allArgs().map(a => a[1]!.queryParams!['only'])).toEqual(['2', '2']);
  }));

  it('Teilen: die Linien durch die Stellung, das PGN kommt erst beim Öffnen des Menüs', fakeAsync(() => {
    setup('?only=2&color=w&moves=e4');
    expect(getPgnText).not.toHaveBeenCalled();
    el().querySelector<HTMLElement>('.rep-share-btn')!.click(); settle();
    expect(getPgnText).toHaveBeenCalledOnceWith(2);
    document.querySelector<HTMLElement>('.share-pgn')!.click(); settle();
    const target = copyPgn.calls.mostRecent().args[0];
    expect([target.repertoireId, target.lineName, target.current.san, target.canPublish]).toEqual([2, 'Linie A', 'e4', true]);
    choose(2, 3);
    expect(el().querySelector('.rep-share-btn')).withContext('nur mit genau einem Repertoire').toBeNull();
  }));

  it('Teilen findet die Stellung auch über eine andere Zugfolge', fakeAsync(() => {
    setup('?only=2&color=w&moves=Nf3,c5,e4');
    void page.share.load(2); settle();
    const target = page.shareTarget()!;
    expect(target.lineName).toBe('Linie A');
    expect(target.current.san).toBe('Nf3');
  }));
});
