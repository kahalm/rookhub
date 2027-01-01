import { TestBed } from '@angular/core/testing';
import { showAccountView } from '@rh/core/account-view';
import { KidsEndlessStore } from './kids-endless.store';
import { KidsProgressStore } from './kids-progress.store';
import { KidsStarsStore } from './kids-stars.store';

/** Zwei offene Tabs: der aeltere darf beim naechsten Spielzug nicht zurueckschreiben, was der andere dazubekommen hat. */
describe('Spielstand in zwei Tabs', () => {
  beforeEach(() => { localStorage.clear(); TestBed.resetTestingModule(); });
  afterEach(() => localStorage.clear());

  /** Der andere Tab schreibt: gespeichert ist es schon, hier kommt nur das Ereignis an. */
  function otherTab(key: string, value: unknown): void {
    const newValue = typeof value === 'string' ? value : JSON.stringify(value);
    localStorage.setItem(key, newValue);
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
  }
  const level = (stars: number) => ({ stars, runIndex: 0, runMistakes: 0, runAt: 1 });
  const saved = (key: string) => JSON.parse(localStorage.getItem(key)!);

  it('Stufen: beide Seiten bleiben erhalten', () => {
    const store = TestBed.inject(KidsProgressStore);
    store.completeRun(1);
    otherTab('rh-kids-progress-v1', { levels: { 1: level(1), 9: level(2) }, courses: { 7: { solved: [71] } }, owner: null });
    expect(store.level(9).stars).toBe(2);
    store.recordSolved(2, 0);
    const now = saved('rh-kids-progress-v1');
    expect([now.levels[1].stars, now.levels[9].stars, now.courses[7].solved]).toEqual([3, 2, [71]]);
  });

  it('ein anderes Konto und Unlesbares werden nicht eingemischt; nach dem Abbau hoert niemand mehr zu', () => {
    const store = TestBed.inject(KidsProgressStore);
    store.completeRun(1);
    otherTab('rh-kids-progress-v1', { levels: { 9: level(2) }, courses: {}, owner: 5 });
    for (const bad of ['{', 'null', '7']) otherTab('rh-kids-progress-v1', bad);
    expect(store.totalStars()).toBe(3);
    TestBed.resetTestingModule();
    otherTab('rh-kids-progress-v1', { levels: { 9: level(2) }, courses: {}, owner: null });
    expect(store.totalStars()).toBe(3);
  });

  it('waehrend „Als Nutzer ansehen" gehoert der Schluessel dem eigenen Konto: nichts einmischen', () => {
    const store = TestBed.inject(KidsProgressStore);
    showAccountView('tab');
    try {
      window.dispatchEvent(new StorageEvent('storage', { key: 'rh-kids-progress-v1', newValue: JSON.stringify({ levels: { 9: level(2) }, courses: {}, owner: null }) }));
      expect(store.totalStars()).toBe(0);
    } finally { showAccountView(null); }
  });

  it('Endlos und Sternenjagd genauso', () => {
    const endless = TestBed.inject(KidsEndlessStore);
    const stars = TestBed.inject(KidsStarsStore);
    endless.record({ at: 5, solved: 3, maxRating: 900, firstMistakeRating: null });
    stars.complete(1);
    otherTab('rh-kids-endless-v1', { runs: [{ at: 6, solved: 30, maxRating: 900, firstMistakeRating: null }], best: 30 });
    otherTab('rh-kids-stars-v1', { done: [4], unlocked: [] });
    expect(endless.best()).toBe(30);
    expect(endless.runs().length).toBe(2);
    expect(stars.toDto().done).toEqual([1, 4]);
  });
});
