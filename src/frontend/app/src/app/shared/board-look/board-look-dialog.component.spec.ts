import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { BoardLookDialogComponent } from './board-look-dialog.component';
import { BoardLookFieldsComponent } from './board-look-fields.component';
import { PreferencesService } from '../../core/preferences.service';

describe('BoardLookDialogComponent („Brett & Figuren“)', () => {
  let prefs: { boardTheme: string; pieceSet: string; boardLook: ReturnType<typeof signal>;
    setBoardTheme: jasmine.Spy; setPieceSet: jasmine.Spy };
  let close: jasmine.Spy;

  function render() {
    prefs = {
      boardTheme: 'blue', pieceSet: 'merida', boardLook: signal({ boardTheme: 'blue', pieceSet: 'merida' }),
      setBoardTheme: jasmine.createSpy('setBoardTheme'), setPieceSet: jasmine.createSpy('setPieceSet'),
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

  it('zeigt Vorschau und die beiden Auswahlen mit der aktuellen Einstellung', () => {
    const fixture = render();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('[data-testid="board-look-preview"] .blf-sq').length).toBe(8);
    expect(el.querySelector<HTMLImageElement>('.blf-piece')!.getAttribute('src')).toBe('/piece/merida/wK.svg');
    expect(el.querySelector<HTMLElement>('.blf-sq')!.style.backgroundColor).toBe('rgb(212, 227, 237)');   // blue hell
    expect(el.querySelectorAll('mat-select').length).toBe(2);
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
    expect(close).toHaveBeenCalledWith(true);
  });
});
