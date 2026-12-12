import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { SummaryLanguageService } from '../games/summary/summary-language.service';
import { SAME_AS_UI, SummaryLanguageCardComponent } from './summary-language-card.component';

describe('SummaryLanguageCardComponent (1.150.0)', () => {
  function render(setting: string | null) {
    const languages = jasmine.createSpyObj<SummaryLanguageService>('SummaryLanguageService', ['setting', 'set']);
    languages.setting.and.returnValue(of(setting));
    TestBed.configureTestingModule({
      imports: [SummaryLanguageCardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), { provide: SummaryLanguageService, useValue: languages }],
    });
    const fixture = TestBed.createComponent(SummaryLanguageCardComponent);
    fixture.detectChanges();
    return { fixture, languages };
  }

  it('zeigt die gespeicherte Wahl; ohne Wahl „wie Oberfläche“', () => {
    expect(render(null).fixture.componentInstance.value()).toBe(SAME_AS_UI);
    TestBed.resetTestingModule();
    expect(render('fr').fixture.componentInstance.value()).toBe('fr');
  });

  it('Auswahl speichert; „wie Oberfläche“ als null', () => {
    const { fixture, languages } = render('fr');
    fixture.componentInstance.set('de');
    expect(languages.set).toHaveBeenCalledWith('de');
    fixture.componentInstance.set(SAME_AS_UI);
    expect(languages.set).toHaveBeenCalledWith(null);
    // 25 Sprachen + „wie Oberfläche“ im Auswahlfeld
    expect(fixture.componentInstance.locale.languages.length).toBe(25);
  });
});
