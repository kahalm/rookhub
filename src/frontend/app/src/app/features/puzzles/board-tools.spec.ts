import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { PuzzleBoardComponent } from './puzzle-board.component';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { AnalysisBoardComponent } from '../analysis/analysis-board.component';
import { BoardToolsComponent } from '../../shared/board-tools/board-tools.component';

const FEN = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';

describe('Brettzeile: drehen und FEN kopieren', () => {
  let snack: jasmine.SpyObj<SnackbarService>;

  beforeEach(async () => {
    snack = jasmine.createSpyObj('SnackbarService', ['copy', 'warn']);
    await TestBed.configureTestingModule({
      imports: [BoardToolsComponent, ChessBoardComponent, PuzzleBoardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: SnackbarService, useValue: snack }],
    }).compileComponents();
  });

  const button = (f: ComponentFixture<unknown>, id: string): HTMLButtonElement | null =>
    f.nativeElement.querySelector(`[data-testid="${id}"]`);

  it('kopiert die gezeigte Stellung; ohne Zwischenablage steht sie zum Abschreiben da', async () => {
    const fixture = TestBed.createComponent(BoardToolsComponent);
    fixture.componentRef.setInput('fen', FEN);
    fixture.detectChanges();
    const write = spyOn(navigator.clipboard, 'writeText').and.returnValue(Promise.resolve());
    button(fixture, 'board-copy-fen')!.click();
    await fixture.whenStable();
    expect(write).toHaveBeenCalledOnceWith(FEN);
    expect(snack.copy).toHaveBeenCalledTimes(1);

    write.and.returnValue(Promise.reject(new Error('nein')));
    button(fixture, 'board-copy-fen')!.click();
    await new Promise(r => setTimeout(r));
    expect(snack.warn).toHaveBeenCalledOnceWith(FEN, { duration: 0 });
  });

  it('Anzeige-Brett: dreht die Ansicht hin und zurück, eine neue Stellung lässt sie gedreht', () => {
    const fixture = TestBed.createComponent(ChessBoardComponent);
    fixture.componentRef.setInput('fen', FEN);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const ground = () => (c as unknown as { ground: { state: { orientation: string } } }).ground.state.orientation;
    const seen: boolean[] = [];
    c.turned.subscribe(t => seen.push(t));

    button(fixture, 'board-flip')!.click();
    expect(ground()).toBe('black');
    fixture.componentRef.setInput('fen', '4k3/8/8/8/4P3/8/8/4K3 b - - 0 1');
    fixture.detectChanges();
    expect(ground()).toBe('black');
    button(fixture, 'board-flip')!.click();
    expect(ground()).toBe('white');
    expect(seen).toEqual([true, false]);
  });

  it('Anzeige-Brett: die nächste Aufgabe beginnt ungedreht, auch bei gleicher Farbe und Stellung', () => {
    const fixture = TestBed.createComponent(ChessBoardComponent);
    fixture.componentRef.setInput('fen', FEN);
    fixture.componentRef.setInput('flipped', true);
    fixture.componentRef.setInput('taskKey', 1);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const ground = () => (c as unknown as { ground: { state: { orientation: string } } }).ground.state.orientation;

    button(fixture, 'board-flip')!.click();
    fixture.componentRef.setInput('lastMove', ['e7', 'e8']);
    fixture.detectChanges();
    expect(ground()).withContext('dieselbe Aufgabe').toBe('white');

    fixture.componentRef.setInput('taskKey', 2);
    fixture.detectChanges();
    expect(ground()).toBe('black');
    expect(c.turned()).toBeFalse();
  });

  it('Anzeige-Brett: neu gebaut mit gebundener Drehung bleibt es gedreht (erste Kennung ist kein Wechsel)', () => {
    const fixture = TestBed.createComponent(ChessBoardComponent);
    fixture.componentRef.setInput('fen', FEN);
    fixture.componentRef.setInput('turned', true);
    fixture.componentRef.setInput('taskKey', 1);
    fixture.detectChanges();
    expect(fixture.componentInstance.viewColor).toBe('black');
  });

  it('flipTool/fenTool aus: kein zweiter Knopf neben dem der Seite', () => {
    const fixture = TestBed.createComponent(ChessBoardComponent);
    fixture.componentRef.setInput('flipTool', false);
    fixture.componentRef.setInput('fenTool', false);
    fixture.detectChanges();
    expect(button(fixture, 'board-flip')).toBeNull();
    expect(button(fixture, 'board-copy-fen')).toBeNull();
  });

  it('Analysebrett: Drehknopf nur auf Wunsch, meldet und überlässt das Drehen der Seite; kein „FEN kopieren“', () => {
    const fixture = TestBed.createComponent(AnalysisBoardComponent);
    fixture.componentRef.setInput('fen', FEN);
    fixture.detectChanges();
    expect(button(fixture, 'board-flip')).toBeNull();

    fixture.componentRef.setInput('flippable', true);
    fixture.detectChanges();
    let flips = 0;
    fixture.componentInstance.flip.subscribe(() => flips++);
    button(fixture, 'board-flip')!.click();
    expect(flips).toBe(1);
    expect(fixture.componentInstance.orientation).toBe('white');
    expect(button(fixture, 'board-copy-fen')).toBeNull();
  });

  it('Puzzle-Brett: gedreht zieht weiter dieselbe Seite, die nächste Aufgabe beginnt ungedreht', () => {
    const fixture = TestBed.createComponent(PuzzleBoardComponent);
    fixture.componentRef.setInput('fen', FEN);
    fixture.componentRef.setInput('dests', new Map([['e2', ['e3', 'e4']]]));
    fixture.componentRef.setInput('taskKey', 1);
    fixture.detectChanges();
    const state = () => (fixture.componentInstance as unknown as
      { ground: { state: { orientation: string; movable: { color?: string } } } }).ground.state;

    button(fixture, 'board-flip')!.click();
    fixture.componentRef.setInput('lastMove', ['e7', 'e8']);
    fixture.detectChanges();
    expect(state().orientation).toBe('black');
    expect(state().movable.color).toBe('white');

    fixture.componentRef.setInput('taskKey', 2);
    fixture.detectChanges();
    expect(state().orientation).toBe('white');
  });
});
