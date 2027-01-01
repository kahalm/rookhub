import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { EndlessResultComponent, endlessMistakeIds } from './endless-result.component';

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
    expect(values(el)).toEqual(['2100', '30', '1', 'common.durationMinSec']);
    let again = 0, back = 0, shared = 0;
    cmp.playAgain.subscribe(() => again++);
    cmp.backToPuzzles.subscribe(() => back++);
    cmp.share.subscribe(() => shared++);
    const [b1, b2, b3] = Array.from(el.querySelectorAll('.gameover-actions button')) as HTMLButtonElement[];
    b1.click(); b2.click(); b3.click();
    expect(b2.textContent).toContain('endless.share.button');
    expect([again, shared, back]).toEqual([1, 1, 1]);
  });

  it('Dauer in Worten wie im Verlauf: 21 Minuten sind „21 min 0 s“, nicht „21:00“', () => {
    for (const kind of ['won', 'gameover']) {
      const { el, cmp } = render({ kind, sessionSeconds: 1260 });
      expect(cmp.duration()).toEqual(jasmine.objectContaining({ key: 'common.durationMinSec', m: 21, s: 0 }));
      expect(Array.from(el.querySelectorAll('.go-label')).at(-1)!.textContent).toContain('endless.history.colDuration');
      TestBed.resetTestingModule();
    }
  });

  it('der Kopf der Karte steht mittig wie ihr Inhalt', () => {
    const { el } = render({ kind: 'gameover', maxRating: 1650, solved: 4, level: 6, sessionSeconds: 45 });
    document.body.appendChild(el);
    const middle = (sel: string) => { const r = el.querySelector(sel)!.getBoundingClientRect(); return r.left + r.width / 2; };
    expect(Math.abs(middle('.mat-mdc-card-header-text') - middle('.gameover-card'))).toBeLessThan(2);
    el.remove();
  });

  it('Game Over: Stufe, Fehler-Ratings, je Puzzle „nochmal spielen“ und „analysieren“', () => {
    const { el, cmp } = render({
      kind: 'gameover', maxRating: 1650, solved: 4, level: 6, sessionSeconds: 45, mistakes: [1500, 1600],
      puzzles: [{ puzzleNumber: 1, puzzleId: 9, rating: 1500, solved: false }],
    });
    expect(values(el)).toEqual(['1650', '4', '7', 'common.durationSec']);
    expect(el.querySelector('.mistake-ratings')).not.toBeNull();
    const replayed: number[] = [], analyzed: number[] = [];
    cmp.replayPuzzle.subscribe(id => replayed.push(id));
    cmp.analyzePuzzle.subscribe(id => analyzed.push(id));
    const [replay, analyze] = Array.from(el.querySelectorAll('.review-item.review-failed .review-action')) as HTMLButtonElement[];
    replay.click();
    analyze.click();
    expect(replayed).toEqual([9]);
    expect(analyzed).toEqual([9]);
  });

  // Delta-Review 2026-11-09, F1-016: Liste per Tastatur bedienbar, Status auch als Text. Seit 1.060.0 sind die Aktionen
  // eigene Knöpfe mit Namen (Zeile = Listeneintrag).
  it('Rückblick: Listeneinträge mit Status als Text und benannten Knöpfen (F1-016)', () => {
    const { el } = render({ kind: 'gameover', puzzles: [
      { puzzleNumber: 1, puzzleId: 9, rating: 1500, solved: false }, { puzzleNumber: 2, puzzleId: 10, rating: 1600, solved: true }] });
    const items = Array.from(el.querySelectorAll('.review-item')) as HTMLElement[];
    expect(items.map(b => b.tagName)).toEqual(['LI', 'LI']);
    expect(items.map(b => b.querySelector('.sr-only')!.textContent!.trim())).toEqual(['courses.browse.failed', 'courses.browse.solved']);
    const buttons = Array.from(items[1].querySelectorAll('button')) as HTMLButtonElement[];
    expect(buttons.map(b => b.type)).toEqual(['button', 'button']);
    expect(buttons.map(b => b.getAttribute('aria-label'))).toEqual(['endless.gameOver.replayPuzzle', 'endless.gameOver.analyzePuzzle']);
  });

  it('Rückblick: alle Puzzles, falsche hervorgehoben, das letzte markiert, Themen übersetzt', () => {
    const { el } = render({ kind: 'gameover', puzzles: [
      { puzzleNumber: 1, puzzleId: 9, rating: 1500, solved: true, themes: 'fork short' },
      { puzzleNumber: 2, puzzleId: 10, rating: 1600, solved: false },
      { puzzleNumber: 3, puzzleId: 11, rating: 1700, solved: false }] });
    const items = Array.from(el.querySelectorAll('.review-item')) as HTMLElement[];
    expect(items.map(i => i.classList.contains('review-failed'))).toEqual([false, true, true]);
    expect(items.map(i => !!i.querySelector('.review-tag'))).toEqual([false, false, true]);
    expect(items[2].querySelector('.review-tag')!.textContent!.trim()).toBe('endless.gameOver.lastPuzzle');
    expect(items[0].querySelector('.review-themes')!.textContent).toContain('Fork');
    expect(el.querySelector('.review-hint')!.textContent!.trim()).toBe('endless.gameOver.reviewHint');
  });

  it('Rückblick: ein nicht beendetes Puzzle (Zeit um) ist weder Fehler noch gelöst', () => {
    const { el } = render({ kind: 'gameover', puzzles: [
      { puzzleNumber: 1, puzzleId: 9, rating: 1500, solved: true },
      { puzzleNumber: 2, puzzleId: 10, rating: 1600, solved: false, unfinished: true }] });
    const last = el.querySelectorAll('.review-item')[1] as HTMLElement;
    expect(last.classList).not.toContain('review-failed');
    expect(last.querySelector('.review-icon')!.textContent!.trim()).toBe('schedule');
    expect(last.querySelector('.sr-only')!.textContent!.trim()).toBe('endless.gameOver.unfinished');
  });

  it('Rückblick: „Analysieren“ ist gesperrt, solange die Stellung lädt', () => {
    const { el } = render({ kind: 'gameover', analyzingId: 10, puzzles: [
      { puzzleNumber: 1, puzzleId: 9, rating: 1500, solved: true }, { puzzleNumber: 2, puzzleId: 10, rating: 1600, solved: false }] });
    const analyze = Array.from(el.querySelectorAll('.review-item')).map(i => (i.querySelectorAll('button')[1] as HTMLButtonElement).disabled);
    expect(analyze).toEqual([false, true]);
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

  it('Game Over: „Lauf teilen“ meldet sich über den Output (1.087.0)', () => {
    const { el, cmp } = render({ kind: 'gameover' });
    let shared = 0;
    cmp.share.subscribe(() => shared++);
    (el.querySelector('.gameover-actions .share-run') as HTMLButtonElement).click();
    expect(shared).toBe(1);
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

  it('auf Zeit mit Gutschrift: Zeitangabe „3 min + 5 s“ für Untertitel und Bestwert', () => {
    const { cmp } = render({ kind: 'gameover', solved: 5, timeLimit: 180, timeIncrement: 5, timeUp: true, timedBest: 7 });
    expect((cmp as any).timeLabel()).toEqual({ key: 'endless.timed.minutesInc', params: { n: 3, inc: 5 } });
  });

  // „Fehler nachspielen“ (1.081.0): ein Knopf mit Zahl über der Liste, nur wenn es Fehler gab.
  it('„Fehler nachspielen (n)“: zeigt die Zahl und gibt die verfehlten Puzzles in Lauf-Reihenfolge aus', () => {
    const { el, cmp } = render({ kind: 'gameover', puzzles: [
      { puzzleNumber: 1, puzzleId: 9, rating: 1500, solved: false },
      { puzzleNumber: 2, puzzleId: 10, rating: 1600, solved: true },
      { puzzleNumber: 3, puzzleId: 11, rating: 1700, solved: false }] });
    const btn = el.querySelector('.replay-mistakes-btn') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn.textContent).toContain('endless.gameOver.replayMistakes');
    expect((cmp as any).mistakeIds()).toEqual([9, 11]);
    const emitted: number[][] = [];
    cmp.replayMistakes.subscribe(ids => emitted.push(ids));
    btn.click();
    expect(emitted).toEqual([[9, 11]]);
  });

  it('„Fehler nachspielen“ fehlt, wenn alles gelöst ist und kein Puzzle offen blieb', () => {
    const { el } = render({ kind: 'gameover', puzzles: [
      { puzzleNumber: 1, puzzleId: 9, rating: 1500, solved: true },
      { puzzleNumber: 2, puzzleId: 10, rating: 1600, solved: true }] });
    expect(el.querySelector('.replay-mistakes-btn')).toBeNull();
  });

  // 1.086.0: ohne Fehler, aber mit offenem Puzzle erscheint der Knopf trotzdem (Zahl 1).
  it('„Fehler nachspielen (1)“ auch ohne Fehler, wenn ein Puzzle offen blieb', () => {
    const { el, cmp } = render({ kind: 'gameover', puzzles: [
      { puzzleNumber: 1, puzzleId: 990301, rating: 1500, solved: true },
      { puzzleNumber: 2, puzzleId: 990302, rating: 1600, solved: false, unfinished: true }] });
    const btn = el.querySelector('.replay-mistakes-btn') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect((cmp as any).mistakeIds()).toEqual([990302]);
    const emitted: number[][] = [];
    cmp.replayMistakes.subscribe(ids => emitted.push(ids));
    btn.click();
    expect(emitted).toEqual([[990302]]);
  });
});

describe('endlessMistakeIds', () => {
  it('ohne Zeit: alle verfehlten inklusive des Puzzles, mit dem der Lauf endete', () => {
    expect(endlessMistakeIds([
      { puzzleNumber: 1, puzzleId: 1, rating: 1000, solved: false },
      { puzzleNumber: 2, puzzleId: 2, rating: 1100, solved: true },
      { puzzleNumber: 3, puzzleId: 3, rating: 1200, solved: false },
      { puzzleNumber: 4, puzzleId: 4, rating: 1300, solved: false }])).toEqual([1, 3, 4]);
  });

  it('das offene Puzzle kommt nach den Fehlern ans Ende (auch ohne Fehlzug)', () => {
    expect(endlessMistakeIds([
      { puzzleNumber: 1, puzzleId: 1, rating: 1000, solved: false },
      { puzzleNumber: 2, puzzleId: 2, rating: 1050, solved: true },
      { puzzleNumber: 3, puzzleId: 3, rating: 1100, solved: false },
      { puzzleNumber: 4, puzzleId: 4, rating: 1150, solved: false, unfinished: true }])).toEqual([1, 3, 4]);
  });

  it('ohne offenes Puzzle unverändert', () => {
    expect(endlessMistakeIds([
      { puzzleNumber: 1, puzzleId: 1, rating: 1000, solved: true },
      { puzzleNumber: 2, puzzleId: 2, rating: 1100, solved: false }])).toEqual([2]);
  });

  it('nur das offene Puzzle, wenn es keine Fehler gab', () => {
    expect(endlessMistakeIds([
      { puzzleNumber: 1, puzzleId: 1, rating: 1000, solved: true },
      { puzzleNumber: 2, puzzleId: 2, rating: 1100, solved: false, unfinished: true }])).toEqual([2]);
  });

  it('offenes Puzzle, das schon als Fehler drinsteht → keine Dopplung', () => {
    expect(endlessMistakeIds([
      { puzzleNumber: 1, puzzleId: 5, rating: 1000, solved: false },
      { puzzleNumber: 2, puzzleId: 5, rating: 1000, solved: false, unfinished: true }])).toEqual([5]);
  });

  it('offenes Puzzle, das im Lauf doch gelöst wurde → nicht dabei', () => {
    expect(endlessMistakeIds([
      { puzzleNumber: 1, puzzleId: 6, rating: 1000, solved: true },
      { puzzleNumber: 2, puzzleId: 6, rating: 1000, solved: false, unfinished: true }])).toEqual([]);
  });

  it('nur das LETZTE offene Puzzle zählt', () => {
    expect(endlessMistakeIds([
      { puzzleNumber: 1, puzzleId: 8, rating: 1000, solved: false, unfinished: true },
      { puzzleNumber: 2, puzzleId: 9, rating: 1100, solved: false, unfinished: true }])).toEqual([9]);
  });

  it('dasselbe Puzzle zweimal im Lauf → einmal', () => {
    expect(endlessMistakeIds([
      { puzzleNumber: 1, puzzleId: 7, rating: 1000, solved: false },
      { puzzleNumber: 2, puzzleId: 7, rating: 1000, solved: false }])).toEqual([7]);
  });
});
