import { of } from 'rxjs';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { ReviewNavComponent } from './review-nav.component';

describe('ReviewNavComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [ReviewNavComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReviewNavComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  // Delta-Review 2026-11-09, F1-015: ◀/▶ hatten keinen zugänglichen Namen (mat-icon ist aria-hidden).
  it('◀/▶ tragen einen zugänglichen Namen', async () => {
    await TestBed.configureTestingModule({
      imports: [ReviewNavComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReviewNavComponent);
    fixture.detectChanges();
    const labels = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).map(b => b.getAttribute('aria-label'));
    expect(labels).toEqual(['pgnViewer.nav.first', 'pgnViewer.nav.previous', 'pgnViewer.nav.next', 'pgnViewer.nav.last']);
  });

  // d15-rk-loesung-zugleiste-ohne-spruenge
  it('Sprünge an Anfang/Ende: meldet alle vier Richtungen, am Rand gesperrt', async () => {
    await TestBed.configureTestingModule({
      imports: [ReviewNavComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReviewNavComponent);
    const c = fixture.componentInstance;
    const events: string[] = [];
    c.first.subscribe(() => events.push('first'));
    c.prev.subscribe(() => events.push('prev'));
    c.next.subscribe(() => events.push('next'));
    c.last.subscribe(() => events.push('last'));
    const buttons = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'));
    const at = (index: number) => {
      fixture.componentRef.setInput('currentIndex', index);
      fixture.componentRef.setInput('totalSteps', 4);
      fixture.detectChanges();
      return buttons().map(b => b.disabled);
    };
    expect(at(0)).toEqual([true, true, false, false]);
    expect(at(4)).toEqual([false, false, true, true]);
    expect(at(2)).toEqual([false, false, false, false]);
    expect((fixture.nativeElement as HTMLElement).querySelector('.review-counter')!.textContent).toBe('2 / 4');
    spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(true));   // Rückfrage vor Anfang/Ende (1.243.4)
    buttons().forEach(b => b.click());
    expect(events).toEqual(['first', 'prev', 'next', 'last']);
  });
});
