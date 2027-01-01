import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { of } from 'rxjs';
import { useRealTranslations } from '../../testing/real-translations';
import { RepertoireTrainingService } from './repertoire-training.service';
import { SrConfigDialogComponent } from './sr-config-dialog.component';

describe('SrConfigDialogComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [SrConfigDialogComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => {} } },
        { provide: MAT_DIALOG_DATA, useValue: {} },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SrConfigDialogComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });
});

describe('SrConfigDialogComponent Anzeige (d16)', () => {
  async function render() {
    const user = [{ value: 1, unit: 'w' }, { value: 2.5, unit: 'w' }, { value: 1, unit: 'h' }, { value: 1, unit: 'd' }, { value: 1, unit: 'mo' }];
    TestBed.configureTestingModule({
      imports: [SrConfigDialogComponent],
      providers: [
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => {} } }, { provide: MAT_DIALOG_DATA, useValue: { repertoireId: 1 } },
        { provide: RepertoireTrainingService, useValue: { getConfig: () => of({ user, effective: user, repertoire: null }) } },
      ],
    });
    await useRealTranslations('de');
    const fixture = TestBed.createComponent(SrConfigDialogComponent);
    const settle = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    return { el, settle, units: () => Array.from(el.querySelectorAll('.unit mat-select-trigger')).map(e => e.textContent!.trim()) };
  }

  it('zeigt bei 1 die Einzahl und wechselt mit dem Wert', async () => {
    const { el, settle, units } = await render();
    expect(units()).toEqual(['Woche', 'Wochen', 'Stunde', 'Tag', 'Monat']);
    const input = el.querySelector<HTMLInputElement>('.num input')!;
    input.value = '3';
    input.dispatchEvent(new Event('input'));
    await settle();
    expect(units()[0]).toBe('Wochen');
  });

  it('der scrollende Inhalt trägt den Weiterscroll-Schatten (DESIGN 5.6)', async () => {
    expect((await render()).el.querySelector('mat-dialog-content')!.classList).toContain('rh-scroll-hint');
  });
});
