import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { PreferencesService } from '../../core/preferences.service';
import { MoveNotationSelectComponent } from '../../shared/chess/move-notation-select.component';
import { MoveNotationCardComponent } from './move-notation-card.component';

describe('MoveNotationCardComponent', () => {
  function render() {
    const prefs = { moveNotation: 'english', setMoveNotation: jasmine.createSpy('setMoveNotation') };
    TestBed.configureTestingModule({
      imports: [MoveNotationCardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), { provide: PreferencesService, useValue: prefs }],
    });
    const fixture = TestBed.createComponent(MoveNotationCardComponent);
    fixture.detectChanges();
    const select = fixture.debugElement.query(el => el.componentInstance instanceof MoveNotationSelectComponent)
      .componentInstance as MoveNotationSelectComponent;
    return { prefs, select };
  }

  it('zeigt die gespeicherte Wahl und speichert eine neue sofort', () => {
    const { prefs, select } = render();
    expect(select.value()).toBe('english');
    select.value.set('figurine');
    expect(prefs.setMoveNotation).toHaveBeenCalledOnceWith('figurine');
  });

  it('je Wert ein Beispiel', () => {
    const { select } = render();
    expect(select.options.map(n => select.example(n))).toEqual(['Nf3', '♘f3', 'Nf3']);
  });
});
