import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { EndlessResultComponent } from './endless-result.component';

describe('EndlessResultComponent', () => {
  function render(inputs: Record<string, unknown>) {
    TestBed.configureTestingModule({
      imports: [EndlessResultComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(EndlessResultComponent);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, cmp: fixture.componentInstance };
  }
  const values = (el: HTMLElement) => Array.from(el.querySelectorAll('.go-value')).map(e => e.textContent!.trim());

  it('Sieg: Pokal, Leben statt Stufe, Nochmal/Zurück als Outputs', () => {
    const { el, cmp } = render({ kind: 'won', maxRating: 2100, solved: 30, lives: 1, level: 30, sessionSeconds: 65 });
    expect(el.querySelector('.stockfish-fish')!.textContent).toContain('🏆');
    expect(values(el)).toEqual(['2100', '30', '1', '1:05']);
    let again = 0, back = 0;
    cmp.playAgain.subscribe(() => again++);
    cmp.backToPuzzles.subscribe(() => back++);
    const [b1, b2] = Array.from(el.querySelectorAll('.gameover-actions button')) as HTMLButtonElement[];
    b1.click(); b2.click();
    expect([again, back]).toEqual([1, 1]);
  });

  it('Game Over: Stufe, Fehler-Ratings, Liste öffnet das Puzzle', () => {
    const { el, cmp } = render({
      kind: 'gameover', maxRating: 1650, solved: 4, level: 6, sessionSeconds: 45, mistakes: [1500, 1600],
      puzzles: [{ puzzleNumber: 1, puzzleId: 9, rating: 1500, solved: false }],
    });
    expect(values(el)).toEqual(['1650', '4', '6', '45s']);
    expect(el.querySelector('.mistake-ratings')).not.toBeNull();
    const opened: number[] = [];
    cmp.openPuzzle.subscribe(id => opened.push(id));
    (el.querySelector('.review-item.review-failed') as HTMLElement).click();
    expect(opened).toEqual([9]);
  });

  // Delta-Review 2026-11-09, F1-016: die Ergebnisliste war ein <div (click)> — per Tastatur nicht erreichbar.
  it('Ergebnisliste: Einträge sind Knöpfe mit Status als Text (F1-016)', () => {
    const { el, cmp } = render({ kind: 'gameover', puzzles: [
      { puzzleNumber: 1, puzzleId: 9, rating: 1500, solved: false }, { puzzleNumber: 2, puzzleId: 10, rating: 1600, solved: true }] });
    const items = Array.from(el.querySelectorAll('.review-item')) as HTMLButtonElement[];
    expect(items.map(b => b.tagName)).toEqual(['BUTTON', 'BUTTON']);
    expect(items.map(b => b.type)).toEqual(['button', 'button']);
    expect(items.map(b => b.querySelector('.sr-only')!.textContent!.trim())).toEqual(['courses.browse.failed', 'courses.browse.solved']);
    const opened: number[] = [];
    cmp.openPuzzle.subscribe(id => opened.push(id));
    items[1].focus();
    expect(document.activeElement).toBe(items[1]);
    items[1].click();
    expect(opened).toEqual([10]);
  });

  it('Archivieren folgt den Inputs (OnPush: Änderung der Lauf-Id kommt an)', () => {
    const { fixture, el, cmp } = render({ kind: 'gameover', isLoggedIn: true });
    expect(el.querySelector('.archive-btn')).toBeNull();
    fixture.componentRef.setInput('lastSessionId', 12);   // trifft asynchron nach dem Aufzeichnen ein
    fixture.detectChanges();
    let archived = 0;
    cmp.archive.subscribe(() => archived++);
    (el.querySelector('.archive-btn') as HTMLButtonElement).click();
    expect(archived).toBe(1);
    fixture.componentRef.setInput('lastSessionArchived', true);
    fixture.detectChanges();
    expect(el.querySelector('.archive-btn')).toBeNull();
    expect(el.querySelector('.archived-hint')).not.toBeNull();
  });

  it('History-Detail: nur „Zurück zur History“', () => {
    const { el, cmp } = render({ kind: 'gameover', historyView: true });
    let back = 0;
    cmp.backToHistory.subscribe(() => back++);
    const buttons = el.querySelectorAll('.gameover-actions button');
    expect(buttons.length).toBe(1);
    (buttons[0] as HTMLButtonElement).click();
    expect(back).toBe(1);
  });

  it('auf Zeit: „Zeit abgelaufen“, Untertitel mit Minuten, neuer Bestwert statt Highscore', () => {
    const { el } = render({
      kind: 'gameover', maxRating: 1400, solved: 20, level: 22, sessionSeconds: 180,
      timeLimit: 180, timeUp: true, isNewTimedBest: true, timedBest: 20, isNewHighscore: true,
    });
    expect(el.querySelector('mat-card-title')!.textContent).toContain('endless.timed.timeUpTitle');
    expect(el.querySelector('mat-card-subtitle')!.textContent).toContain('endless.timed.resultSubtitle');
    expect(el.querySelector('.new-highscore')!.textContent).toContain('endless.timed.newBest');
    expect(el.textContent).not.toContain('endless.gameOver.newHighscore');
  });

  it('auf Zeit nach drei Fehlern: normaler Titel, bisheriger Bestwert leise', () => {
    const { el } = render({ kind: 'gameover', solved: 5, timeLimit: 300, timeUp: false, timedBest: 25 });
    expect(el.querySelector('mat-card-title')!.textContent).toContain('endless.gameOver.title');
    expect(el.querySelector('.timed-best-line')!.textContent).toContain('endless.timed.bestShort');
  });
});
