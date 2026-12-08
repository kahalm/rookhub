import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { ClockResetButtonComponent } from './clock-reset-button.component';

describe('ClockResetButtonComponent', () => {
  function make() {
    TestBed.configureTestingModule({ imports: [ClockResetButtonComponent], providers: [provideTranslateService({ fallbackLang: 'en' })] });
    const f = TestBed.createComponent(ClockResetButtonComponent);
    f.detectChanges();
    const clicks: void[] = [];
    f.componentInstance.resetClicked.subscribe(() => clicks.push(undefined));
    return { button: f.nativeElement.querySelector('button') as HTMLButtonElement, clicks };
  }

  it('benannt, eigenes Symbol, 44 px Tippziel', () => {
    const { button } = make();
    expect(button.getAttribute('aria-label')).toBe('puzzles.resetClock');
    expect(button.querySelector('mat-icon')!.textContent).toBe('autorenew');   // `replay` = Aufgabe zurücksetzen
    expect(button.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  });

  it('Zeigerklick behält den Fokus nicht (Leertaste gehört dem Löser), Tastatur schon', () => {
    const { button, clicks } = make();
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button.dispatchEvent(down);
    expect(down.defaultPrevented).toBeTrue();   // Fokus bleibt z. B. im Feld „Zug eingeben“
    button.focus();
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(document.activeElement).not.toBe(button);
    button.focus();
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(document.activeElement).toBe(button);
    expect(clicks.length).toBe(2);
  });
});
