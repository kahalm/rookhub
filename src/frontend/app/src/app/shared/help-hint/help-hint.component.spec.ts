import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { setEinkActive } from '../../core/eink';
import { HELP_DIALOG_MIN_CHARS, HelpHintComponent } from './help-hint.component';

/** Hilfe-Icon (UI-Welle 2): Erklärtext liegt im Tooltip, Klick toggelt ihn (Touch ohne Hover); lange Texte im Dialog. */
describe('HelpHintComponent', () => {
  const LONG = 'Erster Satz zur Sache. ' + 'Noch ein Satz mit Einzelheiten. '.repeat(12) + '\n\nZweiter Absatz.';

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HelpHintComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    });
  });
  afterEach(async () => {
    setEinkActive(false);
    TestBed.inject(MatDialog).closeAll();
    await new Promise(r => setTimeout(r));
  });

  function render(text: string) {
    const fixture = TestBed.createComponent(HelpHintComponent);
    fixture.componentRef.setInput('text', text);
    fixture.detectChanges();
    const btn = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.hh-btn')!;
    return { fixture, btn };
  }
  const dialog = () => document.querySelector<HTMLElement>('mat-dialog-container');

  it('rendert das Icon und toggelt den Tooltip per Klick', () => {
    const { fixture, btn } = render('Erklärung Satz 1.\n\nSatz 2.');
    expect(btn).toBeTruthy();
    expect(btn.getAttribute('aria-label')).toContain('Erklärung');
    expect(btn.hasAttribute('aria-haspopup')).toBeFalse();

    btn.click();
    fixture.detectChanges();
    expect(document.querySelector('.hh-tooltip')).toBeTruthy();   // Tooltip offen
    expect(dialog()).toBeNull();

    btn.click();
    fixture.detectChanges();
  });

  it('das Fragezeichen sitzt mittig im Knopf', () => {
    const { btn } = render('Kurz.');
    const b = btn.getBoundingClientRect(), i = btn.querySelector('mat-icon')!.getBoundingClientRect();
    expect([i.width, i.height]).toEqual([18, 18]);
    expect(Math.abs((i.top + i.bottom) / 2 - (b.top + b.bottom) / 2)).toBeLessThanOrEqual(0.5);
  });

  it('die Grenze liegt bei 280 Zeichen: 279 → Tooltip, 280 → Dialog', () => {
    expect(HELP_DIALOG_MIN_CHARS).toBe(280);
    expect(render('x'.repeat(279)).fixture.componentInstance.long).toBeFalse();
    expect(render('x'.repeat(280)).fixture.componentInstance.long).toBeTrue();
  });

  it('langer Text: Klick öffnet einen Dialog mit Titel und ganzem Text, kein Tooltip', async () => {
    const { fixture, btn } = render(LONG);
    btn.dispatchEvent(new Event('mouseenter'));
    btn.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.querySelector('.hh-tooltip')).toBeNull();
    const box = dialog()!;
    expect(box.querySelector('h2')!.textContent).toContain('nav.help');
    const text = box.querySelector<HTMLElement>('.hh-dialog-text')!;
    expect(text.textContent).toBe(LONG);
    expect(getComputedStyle(text).whiteSpace).toContain('pre-line');
    expect(box.querySelector('mat-dialog-actions button')!.textContent).toContain('common.close');
  });

  it('langer Text für Vorleser und Tastatur: kurzer Name, Dialog beschrieben, Inhalt fokussierbar, Fokus zurück', async () => {
    const { fixture, btn } = render(LONG);
    document.body.appendChild(fixture.nativeElement);
    expect(btn.getAttribute('aria-haspopup')).toBe('dialog');
    expect(btn.getAttribute('aria-label')).toBe('nav.help: Erster Satz zur Sache.');
    btn.focus();
    btn.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const box = dialog()!;
    expect(box.getAttribute('role')).toBe('dialog');
    expect(document.getElementById(box.getAttribute('aria-labelledby')!)!.textContent).toContain('nav.help');
    expect(document.getElementById(box.getAttribute('aria-describedby')!)!.textContent).toBe(LONG);
    expect(box.querySelector('mat-dialog-content')!.getAttribute('tabindex')).toBe('0');
    expect(box.contains(document.activeElement) || document.activeElement === box).toBeTrue();

    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true } as KeyboardEventInit));
    await fixture.whenStable();
    await new Promise(r => setTimeout(r, 20));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(btn);
  });

  it('erster Satz ohne Ende oder sehr lang: auf 120 Zeichen gekürzt', () => {
    const teaser = render('wort '.repeat(80)).fixture.componentInstance.teaser;
    expect(teaser.length).toBeLessThanOrEqual(120);
    expect(teaser.endsWith('…')).toBeTrue();
  });

  it('E-Ink: der Dialog hat einen Rahmen statt Schatten', async () => {
    setEinkActive(true);
    const { fixture, btn } = render(LONG);
    btn.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const surface = getComputedStyle(dialog()!.querySelector('.mat-mdc-dialog-surface')!);
    expect(surface.boxShadow).toBe('none');
    expect(surface.borderTopColor).toBe('rgb(0, 0, 0)');
    expect(parseFloat(surface.borderTopWidth)).toBeGreaterThanOrEqual(1);
  });
});
