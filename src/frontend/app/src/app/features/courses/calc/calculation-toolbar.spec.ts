import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MatTooltip } from '@angular/material/tooltip';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { inFrame } from '../../../testing/phone-frame';
import { CalculationComponent } from './calculation.component';

/** UI-Sweep z1 (z1-rk-calc-werkzeugzeile): einspaltig keine eigene Werkzeugzeile unter dem Brett. */
describe('CalculationComponent Werkzeugzeile', () => {
  const css = ((CalculationComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n').replace(/\s+/g, ' ');
  it('blendet die Leiste unter 900 px aus und zeigt Kopieren + Einstellungen in der Befehlsleiste', () => {
    const narrow = css.slice(css.lastIndexOf('@media (max-width: 899.98px)'));
    expect(narrow).toMatch(/\.calc-rail[^{]*\{ ?display: none/);
    expect(narrow).toMatch(/\.calc-settings-bar[^{]*\{ ?display: inline-flex/);
    expect(narrow).not.toContain('.calc-copy-bar { display: none');
  });
});

describe('CalculationComponent: Abzeichen „Brett eingefroren“', () => {
  it('ist ein Knopf mit Namen, ein Tipp öffnet die Erklärung; am Touchgerät 44 px Trefferfläche', () => {
    TestBed.configureTestingModule({
      imports: [CalculationComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(CalculationComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    c.bookId = 1;
    c.position = { id: 7, bookId: 1, round: '3', title: 'Aufgabe 3', chapter: null, setupMoves: '', comment: null, treeJson: null, treeUpdatedAt: null,
      fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4' };
    c.loading = false;
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const chip = fixture.debugElement.query(By.css('.calc-frozen'));
    const btn = chip.nativeElement as HTMLButtonElement;
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.getAttribute('aria-label')).toBe('calc.frozen');
    const tip = chip.injector.get(MatTooltip);
    expect(tip.message).toBe('calc.frozenHint');
    const show = spyOn(tip, 'show');
    btn.click();
    expect(show).toHaveBeenCalledTimes(1);
    const hit = inFrame(fixture.nativeElement, 390, root => {
      const s = getComputedStyle(root.querySelector('.calc-frozen')!, '::after');
      return [parseFloat(s.width), parseFloat(s.height)];
    }, 844, true);
    expect(Math.min(...hit)).toBeGreaterThanOrEqual(44);
  });
});
