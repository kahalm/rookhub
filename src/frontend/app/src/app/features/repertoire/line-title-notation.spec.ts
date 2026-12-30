import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { RepertoireService } from '../../core/repertoire.service';
import { CreateSubsetDialogComponent } from './create-subset-dialog.component';
import { PositionRepertoiresComponent } from './position-repertoires.component';
import { PositionTreeComponent } from './position-tree.component';
import { RepertoireLinesComponent } from './repertoire-lines.component';
import { RepertoireTrainingService } from './repertoire-training.service';
import { ShareLineDialogComponent } from './share-line-dialog.component';

/** Eigene Linien aus dem Gesamtbaum heißen wie ihre Zugfolge, in der Datei englisch. Angezeigt wird sie in der Sprache der Oberfläche. */
describe('Linientitel in der Notation der Oberfläche', () => {
  const MOVES = '1. e4 e5 2. Nf3 Nc6 3. Bb5', GERMAN = '1. e4 e5 2. Sf3 Sc6 3. Lb5';
  const line = (white: string, gameIndex: number) => ({ index: gameIndex, white, black: 'Eigene Züge', result: '*', date: '', event: 'x',
    opening: null, chapter: 'Eigene Züge', lineKey: 'l' + gameIndex, info: false, gameIndex });

  function render<T>(type: Type<T>, data: unknown, inputs: Record<string, unknown>, after?: (c: T) => void): HTMLElement {
    TestBed.configureTestingModule({
      imports: [type],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => {} } }, { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: AuthService, useValue: { isLoggedIn: true, has: () => false } },
        { provide: RepertoireTrainingService, useValue: { getLineStates: () => of([]), getFlashcardMarks: () => of({ lineKeys: [] }) } },
        { provide: RepertoireService, useValue: { lookupPosition: () => of({ repertoires: [{ repertoireId: 7, repertoireName: 'R', lineCount: 2,
          lines: [{ chapter: 'K', lineName: MOVES, gameIndex: 0, ply: 1 }, { chapter: 'K', lineName: 'Bennet', gameIndex: 1, ply: 1 }] }] }) } },
      ],
    });
    TestBed.inject(TranslateService).use('de');
    const fixture = TestBed.createComponent(type);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    after?.(fixture.componentInstance);
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const texts = (el: HTMLElement, css: string) => Array.from(el.querySelectorAll(css)).map(x => x.textContent!.trim());

  // Die gemerkte Ansicht (z. B. „Ähnliche“) kann aus einem anderen Test stammen, die Reihenfolge ist zufällig.
  beforeEach(() => localStorage.removeItem('rookhub_position_reps_mode'));

  it('„Linien dieser Stellung“; ein gewöhnlicher Name bleibt', () => {
    const el = render(PositionRepertoiresComponent, null, { fen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1' }, c => c.toggle());
    expect(texts(el, '.pr-line-name')).toEqual([GERMAN, 'Bennet']);
  });

  it('Baum der Fortsetzungen', () => {
    const el = render(PositionTreeComponent, null, { nodes: [{ san: 'd6', count: 1, isEnd: true, lineName: MOVES, chapter: 'K', children: [] }] });
    expect(texts(el, '.pt-line')).toEqual([GERMAN]);
  });

  it('Linienliste', () => {
    const el = render(RepertoireLinesComponent, null, { repertoireId: 3, lines: [line(MOVES, 0), line('Bennet', 1)] });
    expect(texts(el, '.line-players')).toEqual([GERMAN, 'Bennet']);
  });

  it('Auswahl für ein neues Repertoire', () => {
    const el = render(CreateSubsetDialogComponent, { repertoireName: 'R', lines: [line(MOVES, 0), line('Bennet', 1)], markedKeys: ['l0'] }, {});
    expect(texts(el, '.line-title')).toEqual([GERMAN, 'Bennet']);
  });

  it('Teilen-Dialog', () => {
    expect(texts(render(ShareLineDialogComponent, { url: 'https://x/l/1', lineTitle: MOVES }, {}), '.line-name')).toEqual([GERMAN]);
  });
});
