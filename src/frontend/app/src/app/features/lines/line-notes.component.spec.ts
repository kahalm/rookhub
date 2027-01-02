import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { LineNotesComponent } from './line-notes.component';

describe('LineNotesComponent: Kommentarfeld', () => {
  it('wächst mit dem Text bis zum Fensterende, die Knöpfe bleiben stehen', async () => {
    TestBed.configureTestingModule({ imports: [LineNotesComponent],
      providers: [provideNoopAnimations(), provideTranslateService(), { provide: SnackbarService, useValue: {} }] });
    const f = TestBed.createComponent(LineNotesComponent);
    f.componentRef.setInput('store', { own: () => ({ notes: new Map() }), inBase: () => true, note: () => undefined, setNote: () => {} });
    f.componentRef.setInput('path', ['e4']);
    const el = f.nativeElement as HTMLElement;
    Object.assign(el.style, { position: 'fixed', left: '0', width: '600px', top: `${window.innerHeight - 90}px` });
    document.body.appendChild(el);
    try {
      f.detectChanges();
      await f.whenStable();
      const field = el.querySelector('textarea')!, button = el.querySelector('button')!;
      const before = field.offsetHeight, at = button.getBoundingClientRect().top;
      field.focus();
      field.value = Array.from({ length: 20 }, (_, i) => `Zeile ${i}`).join('\n');
      field.dispatchEvent(new Event('input'));
      f.detectChanges();
      expect(field.offsetHeight).toBeGreaterThan(before);
      expect(field.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
      expect(field.scrollHeight).toBeGreaterThan(field.clientHeight);
      expect(button.getBoundingClientRect().top).toBe(at);
      // Nicht einmal eine Zeile Platz: lieber nicht begrenzen als ein Schlitz.
      el.style.top = `${window.innerHeight - 20}px`;
      field.dispatchEvent(new Event('focusin', { bubbles: true }));
      expect(field.style.maxHeight).toBe('');
    } finally { el.remove(); }
  });
});
