import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { BoardLookDialogComponent } from './board-look-dialog.component';
import { BoardLookFieldsComponent } from './board-look-fields.component';
import { EinkService } from '../../core/eink.service';
import { PreferencesService } from '../../core/preferences.service';
import { MoveNotationSelectComponent } from '../chess/move-notation-select.component';

describe('BoardLookDialogComponent („Brett & Figuren“)', () => {
  let prefs: { boardTheme: string; pieceSet: string; boardLook: ReturnType<typeof signal>;
    setBoardTheme: jasmine.Spy; setPieceSet: jasmine.Spy; moveNotation: string; setMoveNotation: jasmine.Spy };
  let close: jasmine.Spy;

  function render() {
    prefs = {
      boardTheme: 'blue', pieceSet: 'merida', boardLook: signal({ boardTheme: 'blue', pieceSet: 'merida' }),
      setBoardTheme: jasmine.createSpy('setBoardTheme'), setPieceSet: jasmine.createSpy('setPieceSet'),
      moveNotation: 'language', setMoveNotation: jasmine.createSpy('setMoveNotation'),
    };
    close = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      imports: [BoardLookDialogComponent],
      providers: [
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: PreferencesService, useValue: prefs },
        { provide: MatDialogRef, useValue: { close } },
      ],
    });
    const fixture = TestBed.createComponent(BoardLookDialogComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('zeigt Vorschau und die drei Auswahlen mit der aktuellen Einstellung', () => {
    const fixture = render();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('[data-testid="board-look-preview"] .blf-sq').length).toBe(8);
    expect(el.querySelector<HTMLImageElement>('.blf-piece')!.getAttribute('src')).toBe('/piece/merida/wK.svg');
    expect(el.querySelector<HTMLElement>('.blf-sq')!.style.backgroundColor).toBe('rgb(212, 227, 237)');   // blue hell
    expect(el.querySelectorAll('mat-select').length).toBe(3);
  });

  it('E-Ink-Modus: Hinweis unter „Brett-Design“, sonst keiner', () => {
    const fixture = render();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.blf-note')).toBeNull();
    spyOn(TestBed.inject(EinkService), 'enabled').and.returnValue(true);
    const einkFixture = TestBed.createComponent(BoardLookDialogComponent);
    einkFixture.detectChanges();
    const note = (einkFixture.nativeElement as HTMLElement).querySelector('.blf-note')!;
    expect(note.textContent).toContain('puzzles.theme.einkBoard');
    expect(note.previousElementSibling!.querySelector('[data-testid="board-look-board"]')).not.toBeNull();
  });

  it('Vorschau folgt der Auswahl, gespeichert wird erst mit „Speichern“ — und nur Geändertes', () => {
    const fixture = render();
    const fields = fixture.debugElement.query(sel => sel.componentInstance instanceof BoardLookFieldsComponent)
      .componentInstance as BoardLookFieldsComponent;
    fields.pieceSet.set('celtic');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.blf-piece').getAttribute('src')).toBe('/piece/celtic/wK.svg');
    expect(prefs.setPieceSet).not.toHaveBeenCalled();

    fixture.nativeElement.querySelector('[data-testid="board-look-save"]').click();
    expect(prefs.setPieceSet).toHaveBeenCalledOnceWith('celtic');
    expect(prefs.setBoardTheme).not.toHaveBeenCalled();
    expect(prefs.setMoveNotation).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledWith(true);
  });

  it('Zugschreibweise wird erst mit „Speichern“ übernommen', () => {
    const fixture = render();
    const select = fixture.debugElement.query(el => el.componentInstance instanceof MoveNotationSelectComponent)
      .componentInstance as MoveNotationSelectComponent;
    select.value.set('figurine');
    fixture.detectChanges();
    expect(prefs.setMoveNotation).not.toHaveBeenCalled();
    fixture.nativeElement.querySelector('[data-testid="board-look-save"]').click();
    expect(prefs.setMoveNotation).toHaveBeenCalledOnceWith('figurine');
    expect(prefs.setPieceSet).not.toHaveBeenCalled();
  });
});
