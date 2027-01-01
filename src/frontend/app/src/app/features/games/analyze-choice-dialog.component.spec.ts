import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { useRealTranslations } from '../../testing/real-translations';
import { AnalyzeChoiceDialogComponent } from './analyze-choice-dialog.component';

describe('AnalyzeChoiceDialogComponent', () => {
  it('im schmalen Dialog bleiben beide Symbole 24 px breit, die Texte beginnen auf einer Linie', async () => {
    TestBed.configureTestingModule({
      imports: [AnalyzeChoiceDialogComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), { provide: MatDialogRef, useValue: { close: () => {} } }],
    });
    await useRealTranslations('de');
    const fixture = TestBed.createComponent(AnalyzeChoiceDialogComponent);
    fixture.detectChanges();
    const options = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.options')!;
    options.style.width = '300px';
    const at = (s: string) => Array.from(options.querySelectorAll(s)).map(e => e.getBoundingClientRect());
    expect(at('.option mat-icon').map(r => Math.round(r.width))).toEqual([24, 24]);
    const [a, b] = at('.option .text');
    expect(Math.abs(a.left - b.left)).toBeLessThan(0.5);
  });
});
