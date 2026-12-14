import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { LineStudyCardComponent } from './line-study-card.component';

describe('LineStudyCardComponent', () => {
  function make(revealed: boolean, hidden: boolean) {
    TestBed.configureTestingModule({ imports: [LineStudyCardComponent], providers: [provideTranslateService({ fallbackLang: 'de' })] });
    const f = TestBed.createComponent(LineStudyCardComponent);
    f.componentRef.setInput('revealed', revealed);
    f.componentRef.setInput('hidden', hidden);
    f.detectChanges();
    return f;
  }

  it('vor dem Aufdecken nur „Engine einschalten"', () => {
    const el = make(false, false).nativeElement as HTMLElement;
    expect(el.querySelector('.reveal')?.textContent).toContain('analysis.lineStudy.reveal');
    expect(el.querySelectorAll('button').length).toBe(1);
  });

  // d13-rk-analyse-engine-aus-doppelt: „Ohne Engine" im Kopf tut dasselbe — hier kein zweiter Ausschalter.
  it('aufgedeckt ohne Knopf, weggeschaltet wieder „Engine einschalten"', () => {
    const f = make(true, false);
    expect((f.nativeElement as HTMLElement).querySelector('button')).toBeNull();
    f.componentRef.setInput('hidden', true);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.reveal')?.textContent).toContain('analysis.lineStudy.reveal');
    expect(el.querySelector('.label')?.textContent).toContain('analysis.lineStudy.title');
  });
});
