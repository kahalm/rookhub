import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { parseColor, resolveColor } from '../../testing/contrast';
import { ShareLineDialogComponent } from './share-line-dialog.component';

describe('ShareLineDialogComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [ShareLineDialogComponent],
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
    const fixture = TestBed.createComponent(ShareLineDialogComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('Link endet mit „…“ statt mitten im Zeichen (d15-rk-kopierfeld-ohne-auslassung)', () => {
    TestBed.configureTestingModule({
      imports: [ShareLineDialogComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => {} } }, { provide: MAT_DIALOG_DATA, useValue: { url: 'https://x.test/l/abc' } }],
    });
    const fixture = TestBed.createComponent(ShareLineDialogComponent);
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('.link-input') as HTMLElement;
    expect(getComputedStyle(input).textOverflow).toBe('ellipsis');
    expect(parseColor(getComputedStyle(input).borderTopColor)).toEqual(resolveColor('var(--mat-sys-outline)'));   // d16: in E-Ink schwarz
  });
});
