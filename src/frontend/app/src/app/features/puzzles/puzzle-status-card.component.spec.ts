import { of } from 'rxjs';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { PuzzleStatusCardComponent } from './puzzle-status-card.component';

describe('PuzzleStatusCardComponent', () => {
  async function setup() {
    await TestBed.configureTestingModule({
      imports: [PuzzleStatusCardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    return TestBed.createComponent(PuzzleStatusCardComponent);
  }

  it('Matt nach Fehlzug (solutionHidden): statt Lösungs-Navigation Hinweis + „Lösung zeigen“ (2026-10-23)', async () => {
    const fixture = await setup();
    fixture.componentRef.setInput('mode', 'book');
    fixture.componentRef.setInput('state', 'FAILED');
    fixture.componentRef.setInput('solutionHidden', true);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('app-review-nav')).toBeNull();
    const btn = el.querySelector('.psc-show-solution') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    let clicked = false;
    fixture.componentInstance.showSolutionClicked.subscribe(() => clicked = true);
    btn.click();
    expect(clicked).toBeTrue();

    fixture.componentRef.setInput('solutionHidden', false);
    fixture.detectChanges();
    expect(el.querySelector('app-review-nav')).not.toBeNull();
    expect(el.querySelector('.psc-show-solution')).toBeNull();

    fixture.componentRef.setInput('reviewIndex', 1);
    fixture.componentRef.setInput('reviewTotal', 3);
    fixture.detectChanges();
    spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(true));   // Rückfrage vor Anfang/Ende (1.243.4)
    const jumps: string[] = [];
    fixture.componentInstance.reviewFirst.subscribe(() => jumps.push('first'));
    fixture.componentInstance.reviewLast.subscribe(() => jumps.push('last'));
    const nav = el.querySelectorAll<HTMLButtonElement>('app-review-nav button');
    nav[0].click();
    nav[3].click();
    expect(jumps).toEqual(['first', 'last']);
  });

  it('d14: nach dem Aufgeben hat jeder Textknopf ein Symbol, auch „Wiederholen“', async () => {
    const fixture = await setup();
    for (const [k, v] of Object.entries({ state: 'FAILED', gaveUp: true, canFavorite: true, canRoom: true })) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    const buttons = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.psc-actions button[mat-button]'));
    expect(buttons.length).toBe(4);
    buttons.forEach(b => expect(b.querySelector('mat-icon')).withContext(b.textContent!).not.toBeNull());
  });

  it('showFailedNext aus: kein „Nächstes Puzzle“ nach dem Scheitern, „Nochmal“ bleibt (Knopf steht unter dem Brett)', async () => {
    const fixture = await setup();
    fixture.componentRef.setInput('mode', 'book');
    fixture.componentRef.setInput('state', 'FAILED');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('solver.actions.nextPuzzle');
    fixture.componentRef.setInput('showFailedNext', false);
    fixture.detectChanges();
    expect(el.textContent).not.toContain('solver.actions.nextPuzzle');
    expect(el.textContent).toContain('solver.actions.retry');
  });

  it('ERROR (unspielbare Zugfolge): Meldung statt „Watch the opponent\'s move…“, Überspringen nur mit showSkip (TODO 2026-09-13)', async () => {
    const fixture = await setup();
    fixture.componentRef.setInput('mode', 'book');
    fixture.componentRef.setInput('state', 'ERROR');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.psc-invalid')).not.toBeNull();
    expect(el.textContent).toContain('solver.status.invalidPuzzle');   // ohne geladene Übersetzung: der Schlüssel
    expect(el.textContent).not.toContain('solver.status.watchOpponent');
    expect(el.querySelector('.psc-invalid button')).toBeNull();

    fixture.componentRef.setInput('showSkip', true);
    fixture.detectChanges();
    const btn = el.querySelector('.psc-invalid button') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    let n = 0; fixture.componentInstance.skipClicked.subscribe(() => n++);
    btn.click();
    expect(n).toBe(1);
  });

  it('FAILED + kindOfSolved: wie „Korrekt“ (grünes Häkchen) mit „Correct (kind of)“, Aufgeben bleibt Aufgeben (2026-11-23)', async () => {
    const fixture = await setup();
    fixture.componentRef.setInput('mode', 'book');
    fixture.componentRef.setInput('state', 'FAILED');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.psc-failed')).not.toBeNull();
    expect(el.textContent).toContain('solver.status.incorrect');

    fixture.componentRef.setInput('kindOfSolved', true);
    fixture.detectChanges();
    expect(el.querySelector('.psc-failed')).toBeNull();
    expect(el.querySelector('.psc-solved.psc-kind-of')).not.toBeNull();
    expect(el.querySelector('.psc-result-icon')?.textContent?.trim()).toBe('check_circle');
    expect(el.textContent).toContain('solver.status.correctKindOf');
    expect(el.textContent).not.toContain('solver.status.incorrect');
    expect((el.querySelector('.psc-card') as HTMLElement).getAttribute('data-state')).toBe('FAILED');

    fixture.componentRef.setInput('gaveUp', true);
    fixture.detectChanges();
    expect(el.querySelector('.psc-kind-of')).toBeNull();
    expect(el.textContent).toContain('book.status.gaveUpSolution');
  });

  it('creates (template AOT-compiles + DI resolves)', async () => {
    const fixture = await setup();
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('reicht „Überspringen“ an die Aktionszeile durch (neben Aufgeben, 2026-10-20)', async () => {
    const fixture = await setup();
    fixture.componentRef.setInput('mode', 'book');
    fixture.componentRef.setInput('state', 'AWAITING_USER_MOVE');
    fixture.componentRef.setInput('showSkip', true);
    fixture.detectChanges();
    const skip = fixture.nativeElement.querySelector('.ytp-skip') as HTMLButtonElement;
    expect(skip).not.toBeNull();
    let n = 0; fixture.componentInstance.skipClicked.subscribe(() => n++);
    skip.click();
    expect(n).toBe(1);
  });

  it('exposes the solver state as data-state for the E2E specs', async () => {
    const fixture = await setup();
    const card = () => fixture.nativeElement.querySelector('.psc-card') as HTMLElement;

    fixture.componentRef.setInput('state', 'AWAITING_USER_MOVE');
    fixture.detectChanges();
    expect(card().getAttribute('data-state')).toBe('AWAITING_USER_MOVE');

    fixture.componentRef.setInput('state', 'SOLVED');
    fixture.detectChanges();
    expect(card().getAttribute('data-state')).toBe('SOLVED');
  });

  // Codereview UX-045: wartet der Löser nur auf die Spielweise, bittet die Karte um die Wahl statt „lädt…".
  it('LOADING + awaitingSolveMode: Bitte um die Spielweise statt Lade-Spinner', async () => {
    const fixture = await setup();
    fixture.componentRef.setInput('mode', 'book');
    fixture.componentRef.setInput('state', 'LOADING');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('mat-spinner')).not.toBeNull();
    expect(el.textContent).toContain('solver.status.loading');

    fixture.componentRef.setInput('awaitingSolveMode', true);
    fixture.detectChanges();
    expect(el.querySelector('mat-spinner')).toBeNull();
    expect(el.textContent).toContain('solveMode.awaitingChoice');
    const text = Array.from(el.querySelectorAll('.psc-text')).find(p => p.textContent!.includes('solveMode.awaitingChoice'))!;
    expect(getComputedStyle(text).textAlign).withContext('mehrzeilig mittig').toBe('center');
    expect(el.textContent).not.toContain('solver.status.loading');
  });

  it('„Gemeinsam analysieren“ (1.103.0): nur nach dem Lösen bzw. Scheitern und nur mit canRoom', async () => {
    const fixture = await setup();
    fixture.componentRef.setInput('mode', 'book');
    fixture.componentRef.setInput('state', 'SOLVING');
    fixture.componentRef.setInput('canRoom', true);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.psc-room')).toBeNull();
    for (const state of ['SOLVED', 'FAILED']) {
      fixture.componentRef.setInput('state', state);
      fixture.detectChanges();
      const btn = el.querySelector('.psc-room') as HTMLButtonElement;
      expect(btn).withContext(state).not.toBeNull();
      let n = 0; fixture.componentInstance.roomClicked.subscribe(() => n++);
      btn.click();
      expect(n).toBe(1);
    }
    fixture.componentRef.setInput('canRoom', false);
    fixture.detectChanges();
    expect(el.querySelector('.psc-room')).toBeNull();
  });
});

// UI-Sweep 2026-11-10 (d10-rk-puzzle-lieben-statt-favorit): der Herz-Knopf spricht vom Merken/Favoriten wie die Zielseite.
describe('PuzzleStatusCardComponent Herz-Knopf-Texte', () => {
  async function load(lang: string): Promise<{ favorites: Record<string, string> }> {
    for (const url of [`/i18n/${lang}.json`, `/base/i18n/${lang}.json`]) {
      const res = await fetch(url);
      if (res.ok) return res.json();
    }
    throw new Error(lang + '.json nicht ladbar');
  }

  it('„Correct (kind of)“ / „Geschafft (mehr oder weniger)“ in allen Sprachen', async () => {
    const langs = ['ar', 'cs', 'de', 'el', 'en', 'es', 'fa', 'fr', 'hi', 'hr', 'hu', 'id', 'it', 'ja', 'ko', 'nl', 'pl',
      'pt', 'ro', 'ru', 'sv', 'tr', 'uk', 'vi', 'zh'];
    const all = await Promise.all(langs.map(l => load(l))) as unknown as { solver: { status: Record<string, string> } }[];
    expect(all[langs.indexOf('en')].solver.status['correctKindOf']).toBe('Correct (kind of)');
    expect(all[langs.indexOf('de')].solver.status['correctKindOf']).toBe('Geschafft (mehr oder weniger)');
    for (const d of all) expect(d.solver.status['correctKindOf']).toBeTruthy();
  });

  it('de: „Zu Favoriten“/„In Favoriten“, Leerzustand nennt die Favoriten; en ohne “Love”', async () => {
    const [de, en] = await Promise.all([load('de'), load('en')]);
    expect(de.favorites['love']).toBe('Zu Favoriten');
    expect(de.favorites['loved']).toBe('In Favoriten');
    expect(de.favorites['empty']).toBe('Noch keine Favoriten.');
    for (const lang of [de, en]) {
      for (const k of ['love', 'loved', 'empty']) expect(lang.favorites[k]).not.toMatch(/lieb|love/i);
    }
  });
});
