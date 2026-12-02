import { TestBed } from '@angular/core/testing';
import { FlashcardBoardComponent, hatchPathFor } from './flashcard-board.component';

/**
 * UI-Sweep a1 (a1-rk-flashcard-koordinaten-dunkel): die Linien-/Reihenbezeichner liegen neben dem Brett auf der Karte
 * und nehmen die Textfarbe der Umgebung — vorher fest #3a352c, im dunklen Design praktisch unsichtbar.
 */
describe('FlashcardBoardComponent Koordinaten', () => {
  function render(coordinates: boolean): HTMLElement {
    const fixture = TestBed.createComponent(FlashcardBoardComponent);
    fixture.componentRef.setInput('fen', '8/8/8/8/8/8/8/8 w - - 0 1');
    fixture.componentRef.setInput('coordinates', coordinates);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('16 Bezeichner in currentColor mit 70 % Deckkraft, kein fester Farbwert', () => {
    const texts = Array.from(render(true).querySelectorAll('text'));
    expect(texts.length).toBe(16);
    for (const t of texts) {
      expect(t.getAttribute('fill')).toBe('currentColor');
      expect(t.getAttribute('opacity')).toBe('0.7');
    }
  });

  it('folgt der Textfarbe der Umgebung (hell im dunklen Design)', () => {
    const el = render(true);
    el.style.color = 'rgb(227, 226, 230)';
    document.body.appendChild(el);
    try {
      expect(getComputedStyle(el.querySelector('text')!).fill).toBe('rgb(227, 226, 230)');
    } finally {
      el.remove();
    }
  });

  it('ohne coordinates keine Bezeichner', () => {
    expect(render(false).querySelectorAll('text').length).toBe(0);
  });
});

/** Aufgabenblatt-Brettthemen (Wunsch 02.12.2026): S/W-Druck ohne Grauraster, flache App-Themen. */
describe('FlashcardBoardComponent Brett-Thema', () => {
  function render(boardTheme?: string): HTMLElement {
    const fixture = TestBed.createComponent(FlashcardBoardComponent);
    fixture.componentRef.setInput('fen', '8/8/8/8/8/8/8/8 w - - 0 1');
    fixture.componentRef.setInput('coordinates', true);
    if (boardTheme) fixture.componentRef.setInput('boardTheme', boardTheme);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const fills = (el: HTMLElement, cls: string) =>
    new Set(Array.from(el.querySelectorAll(`rect.${cls}`)).map(r => r.getAttribute('fill')));

  it('Standard bleibt braun (Lernkarten unverändert), ohne Rahmen', () => {
    const el = render();
    expect([...fills(el, 'fb-l')]).toEqual(['#f0d9b5']);
    expect([...fills(el, 'fb-d')]).toEqual(['#b58863']);
    expect(el.querySelector('.fb-frame')).toBeNull();
  });

  it('bw: weiße Felder, dunkle mit Schraffur als echte Linien (kein <pattern>), schwarzer Rand, Koordinaten voll deckend', () => {
    const el = render('bw');
    expect([...fills(el, 'fb-l')]).toEqual(['#fff']);
    expect([...fills(el, 'fb-d')]).toEqual(['#fff']);
    expect(el.querySelector('pattern')).toBeNull();
    const hatch = el.querySelector('path.fb-hatch')!;
    expect(hatch.getAttribute('stroke')).toBe('#000');
    expect((hatch.getAttribute('d')!.match(/M/g) ?? []).length).toBeGreaterThan(32 * 8);   // je dunkles Feld mehrere Striche
    expect(el.querySelector('.fb-frame')!.getAttribute('stroke')).toBe('#000');
    expect(el.querySelector('text')!.getAttribute('opacity')).toBe('1');
  });

  it('Schraffur bleibt in den dunklen Feldern (kein Strich ragt in ein helles Feld)', () => {
    const d = hatchPathFor([{ x: 1, y: 0, light: false }, { x: 0, y: 0, light: true }]);
    const nums = (d.match(/-?[0-9.]+/g) ?? []).map(Number);
    expect(nums.length).toBeGreaterThan(0);
    for (let i = 0; i < nums.length; i += 2) {
      expect(nums[i]).toBeGreaterThanOrEqual(1);
      expect(nums[i]).toBeLessThanOrEqual(2);
      expect(nums[i + 1]).toBeGreaterThanOrEqual(0);
      expect(nums[i + 1]).toBeLessThanOrEqual(1);
    }
    expect(hatchPathFor([{ x: 0, y: 0, light: true }])).toBe('');
  });

  it('bwgray: sehr helles Grau statt Schraffur; flaches App-Thema übernimmt dessen Farben', () => {
    const gray = render('bwgray');
    expect([...fills(gray, 'fb-d')]).toEqual(['#d4d4d4']);
    expect(gray.querySelector('path.fb-hatch')).toBeNull();
    expect([...fills(render('green'), 'fb-d')]).toEqual(['#769656']);
  });
});
