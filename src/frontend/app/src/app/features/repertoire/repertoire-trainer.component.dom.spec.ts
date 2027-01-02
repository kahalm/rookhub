import { DEFAULT_LEARN_SETTINGS, LEARN_SETTINGS_KEY, saveLearnSettings } from './repertoire-learn-settings';
import { ChangeDetectorRef } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { EMPTY, of, throwError } from 'rxjs';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { RepertoireTrainerComponent } from './repertoire-trainer.component';
import { RepertoireTrainingService } from './repertoire-training.service';
import { RepertoireExplorerService, DEFAULT_EXPLORER_SETTINGS } from './repertoire-explorer.service';
import { StockfishService } from '../puzzles/stockfish.service';
import { lineKeyFromSans } from './repertoire-line-key.util';
import { inFrame } from '../../testing/phone-frame';

/** Gerenderte Lern-Ansicht des Trainers (UI-Sweep 2026-10-12, v1-rk-trainer-learn-*). */
describe('RepertoireTrainerComponent (gerendert, Lernmodus)', () => {
  let lastFixture: ComponentFixture<RepertoireTrainerComponent> | null = null;
  afterEach(() => localStorage.removeItem('rookhub_rep_train_chaptercolor_1'));

  async function render(pgn: string, learned: string[] = []): Promise<HTMLElement> {
    localStorage.setItem('rookhub_rep_train_chaptercolor_1', JSON.stringify({ 'Chapter A': 'w', '?': 'w' }));
    await TestBed.configureTestingModule({
      imports: [RepertoireTrainerComponent],
      providers: [
        { provide: OfflineQueueService, useValue: { enqueue: () => true } },   // der echte Dienst hält whenStable() 4 s auf
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: {
          paramMap: { get: () => '1' },
          queryParamMap: { get: (k: string) => k === 'mode' ? 'learn' : null },
        } } },
        { provide: RepertoireTrainingService, useValue: { getPgn: () => of(pgn), getLineStates: () => of(learned.map(sans => ({ lineKey: lineKeyFromSans(sans.split(' ')), level: 1, reps: 1, lapses: 0,
          dueAt: '2100-01-01T00:00:00Z', lastReviewedAt: null, inPool: true, paused: false }))) } },
        { provide: StockfishService, useValue: { init: () => Promise.resolve(), getEval: () => Promise.resolve('') } },
        { provide: RepertoireExplorerService, useValue: { run: () => EMPTY, effectiveSettings: () => of(DEFAULT_EXPLORER_SETTINGS) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireTrainerComponent);
    lastFixture = fixture;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('d16: „Zurück“ ist ein Rahmenknopf mit Namen, bis 768 px nur der Pfeil', async () => {
    const el = await render('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 e5 2. Nf3 *');
    const back = el.querySelector('.bar a.back')!;
    expect(back.classList).toContain('mat-mdc-outlined-button');
    expect(back.getAttribute('aria-label')).toBe('common.back');
    document.body.appendChild(el);
    try {
      for (const [width, text] of [[390, false], [700, false], [1000, true]] as const) inFrame(el, width, root => {
        const a = root.querySelector<HTMLElement>('.bar a.back')!;
        expect(a.querySelector<HTMLElement>('.mdc-button__label span')!.offsetWidth > 0).withContext(width + ' px').toBe(text);
        expect(a.offsetWidth).toBeGreaterThanOrEqual(40);
      });
    } finally { el.remove(); }
  });

  it('d16: Schalter und Blätterpfeile unter dem Brett stehen beim Lernen und in der Leseansicht gleich', async () => {
    const el = await render('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 {Zentrum.} e5 2. Nf3 *');
    const measure = (width: number) => inFrame(el, width, root => {
      const row = root.querySelector<HTMLElement>('.board-nav, .nav')!, switches = row.querySelector<HTMLElement>('.switches')!;
      const first = switches.querySelector('button')!, buttons = () => [...switches.querySelectorAll<HTMLElement>('button, a')];
      while (buttons().length < 4) switches.append(first.cloneNode(true));   // Gesamtbaum und Engine dazu
      const at = buttons().map(b => b.getBoundingClientRect().left);
      return [...at, ...[...row.querySelectorAll('app-move-nav button')].map(b => b.getBoundingClientRect().left)];
    }, 1100, true);   // hoch genug, damit das Brett der Leseansicht die Breite füllt
    const widths = [390, 376, 370];
    const learn = widths.map(measure);
    learn.forEach((at, i) => expect(at[4] - at[3]).withContext(`${widths[i]} px: Pfeile nicht auf dem letzten Schalter`).toBeGreaterThanOrEqual(40));
    el.querySelector<HTMLButtonElement>('.reading-switch')!.click(); lastFixture!.detectChanges(); lastFixture!.detectChanges();
    expect(el.querySelector('app-reading-view')).not.toBeNull();
    widths.forEach((w, i) => measure(w).forEach((left, k) =>
      expect(Math.abs(left - learn[i][k])).withContext(`${w} px, Knopf ${k + 1}: ${left} statt ${learn[i][k]}`).toBeLessThanOrEqual(1)));
  });

  it('zeigt den Kommentar zum vorgezeigten Zug nur einmal, im Text unter dem Zug', async () => {
    const el = await render('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 {Weiß besetzt das Zentrum.} e5 2. Nf3 *');
    expect([...el.querySelectorAll('.text-box .comment')].map(c => c.textContent!.trim())).toEqual(['Weiß besetzt das Zentrum.']);
    expect(el.querySelector('.ctx-comment, .comment-box')).toBeNull();
    expect(el.querySelector('.learn-continue')).not.toBeNull();   // Halt bis zum Weitertippen bleibt
  });

  it('Züge im Kommentar sind Knöpfe: der Tipp zeigt ihre Stellung, der Kommentar bleibt stehen, und das Lernen geht danach dort weiter', async () => {
    const el = await render('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 {Nach 1...c5 2.Nf3 wird es sizilianisch.} e5 2. Nf3 *');
    const c = lastFixture!.componentInstance, card = el.querySelector('.text-box .comment')!, before = c.fen;
    const moves = [...card.querySelectorAll<HTMLButtonElement>('.cmt-move')];
    expect(moves.map(m => m.textContent)).toEqual(['1...c5', '2.Nf3']);
    moves[1].click(); lastFixture!.detectChanges();
    expect(c.fen.split(' ')[0]).toBe('rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R');
    expect([c.isPlayable, el.querySelector('.text-box .comment') === card, moves[1].classList.contains('active')]).toEqual([false, true, true]);
    el.querySelector<HTMLButtonElement>('.peek-end')!.click(); lastFixture!.detectChanges();
    expect([c.peek.isOpen, c.phase, c.fen]).toEqual([false, 'LEARN_SHOW', before]);
  });

  it('Halt beim Kommentar des Gegnerzugs: nur dieser Kommentar, der nächste eigene Zug bleibt verdeckt', async () => {
    const el = await render('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 e5 {Hält das Zentrum.} 2. Nf3 {Greift e5 an.} *');
    const s = (lastFixture!.componentInstance as unknown as { session: { phase: string; holdComment: string; currentPly: number } }).session;
    s.phase = 'COMMENT'; s.holdComment = 'Hält das Zentrum.'; s.currentPly = 2;
    lastFixture!.componentRef.injector.get(ChangeDetectorRef).markForCheck(); lastFixture!.detectChanges();
    expect([...el.querySelectorAll('.text-box .comment')].map(c => c.textContent!.trim())).toEqual(['Hält das Zentrum.']);
    expect(el.querySelector('.side')!.textContent).not.toContain('Greift e5 an.');
    expect(el.querySelector('.text-box')!.textContent).not.toContain('Nf3');
    expect(el.querySelector('.text-box .m.active')!.textContent!.trim()).toBe('e5');
    expect(el.querySelector('.prompt')).withContext('noch nichts zu ziehen').toBeNull();
    expect(el.querySelector('.side-task .comment-hold button')).not.toBeNull();
  });

  it('Lernen grenzt ab: bekannte Züge blass, der erste neue markiert; die Alternativen zeigen ihren Lernstand und lassen sich ansehen', async () => {
    const kopf = '[Event "Rep"]\n[White "x"]\n[Black "Chapter A"]\n\n';
    const el = await render(`${kopf}1. e4 c5 2. Nf3 *\n\n${kopf}1. e4 e5 {Hält das Zentrum.} 2. Nf3 *\n`, ['e4 c5 Nf3']);
    expect(el.querySelector('app-line-branches')).withContext('der neue Zug ist noch nicht gespielt').toBeNull();
    const s = (lastFixture!.componentInstance as unknown as { session: { phase: string; currentPly: number; reviewPly: number } }).session;
    s.phase = 'LINE_DONE'; s.currentPly = 3; s.reviewPly = 3;
    lastFixture!.componentRef.injector.get(ChangeDetectorRef).markForCheck(); lastFixture!.detectChanges();
    expect([...el.querySelectorAll('.text-box .m')].map(m => m.classList.contains('old'))).toEqual([true, false, false]);
    const rows = () => [...el.querySelectorAll<HTMLButtonElement>('.branch-move')];
    expect(rows().map(b => [b.querySelector('.san')!.textContent, b.classList.contains('done'), b.classList.contains('open'), b.getAttribute('aria-current')]))
      .toEqual([['c5', true, false, null], ['e5', false, true, 'true']]);
    expect(rows()[1].querySelector('.san')!.parentElement!.innerText.replace('e5', '')).withContext('keine Zahlen in der Zeile').not.toMatch(/\d/);
    const c = lastFixture!.componentInstance;
    rows()[0].click(); lastFixture!.detectChanges();
    expect([c.peek.other, c.fen.split(' ')[0]]).toEqual([true, 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR']);
    expect(el.querySelector('.peek-learn')).not.toBeNull();
    expect([...el.querySelectorAll('.text-box .m')].map(m => m.textContent!.trim())).toEqual(['1.e4', 'c5']);
    rows()[1].click(); lastFixture!.detectChanges();
    expect(c.peek.isOpen).withContext('der Zug der laufenden Linie führt zurück').toBeFalse();
  });

  it('„Zug zurück“ steht unter dem Brett immer da, am Anfang gesperrt: der Tipp darauf heißt nicht „Weiter“; „vor“ schon', async () => {
    const el = await render('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 {Zentrum.} e5 2. Nf3 *');
    const nav = (c: string) => el.querySelector<HTMLButtonElement>(`.board-nav .${c}`)!;
    expect(nav('nav-prev').getAttribute('aria-disabled')).toBe('true');
    nav('nav-prev').click();
    expect(lastFixture!.componentInstance.phase).toBe('LEARN_SHOW');
    nav('nav-next').click();
    expect(lastFixture!.componentInstance.phase).toBe('PLAYING');
  });

  it('Leseansicht: derselbe Kopf, dieselben Alternativen, derselbe Schalter und ein Hauptknopf wie beim Lernen', async () => {
    const kopf = '[Event "Rep"]\n[White "x"]\n[Black "Chapter A"]\n\n';
    const el = await render(`${kopf}1. e4 {Zentrum.} e5 *\n\n${kopf}1. d4 d5 *\n`), f = lastFixture!;
    const shared = () => ['.lead', 'app-line-branches', '.reading-switch'].map(q => el.querySelector(q)?.textContent?.trim());
    const lernen = shared();
    expect(lernen.every(t => !!t)).withContext(String(lernen)).toBeTrue();
    el.querySelector<HTMLButtonElement>('.reading-switch')!.click(); f.detectChanges(); f.detectChanges();
    expect(el.querySelector('app-reading-view')).not.toBeNull();
    expect(shared()).toEqual(lernen);
    expect(el.querySelectorAll('.mat-mdc-unelevated-button').length).toBe(1);
    el.querySelector<HTMLButtonElement>('.side-task .reading-next')!.click(); f.detectChanges();
    expect([el.querySelector('app-reading-view'), f.componentInstance.phase]).toEqual([null, 'LEARN_SHOW']);
  });

  // d4-rk-lernen-anweisung-widerspruch
  it('Leseansicht: ein eingeschalteter Schalter ist auch dort gefüllt', async () => {
    const el = await render('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 {Zentrum.} e5 2. Nf3 *');
    el.style.setProperty('--mat-sys-secondary-container', 'rgb(1, 2, 3)');
    document.body.appendChild(el);
    try {
      const fill = () => getComputedStyle(el.querySelector('.reading-switch')!).backgroundColor;
      expect(fill()).not.toBe('rgb(1, 2, 3)');
      lastFixture!.componentInstance.toggleReading();
      lastFixture!.componentRef.injector.get(ChangeDetectorRef).markForCheck(); lastFixture!.detectChanges();
      expect(el.querySelector('app-reading-view .reading-switch')).not.toBeNull();
      expect(fill()).toBe('rgb(1, 2, 3)');
    } finally { el.remove(); }
  });

  it('LEARN_SHOW (Trainer spielt vor, Brett gesperrt): kein „spiel …“-Imperativ', async () => {
    // Mit Kommentar hält LEARN_SHOW bis zum Weitertippen (ohne springt es nach 1 s zurück).
    const el = await render('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 {Zentrum.} e5 2. Nf3 *');
    expect(el.querySelector('.feedback.learn')).withContext('LEARN_SHOW erwartet').not.toBeNull();
    expect(el.querySelector('.prompt')).toBeNull();
  });

  it('Figurenbuchstaben der Oberflächensprache: Zugliste, Kommentar-Überschrift und vorgezeigter Zug', async () => {
    const el = await render('[Event "Rep"]\n[White "1.Nf3"]\n[Black "Chapter A"]\n\n1. Nf3 {Springer zuerst.} Nf6 2. g3 *');
    const tr = TestBed.inject(TranslateService);
    tr.setTranslation('de', { repertoireTrainer: { learnShow: 'Merke: {{move}}' } });
    tr.use('de');
    lastFixture!.componentRef.injector.get(ChangeDetectorRef).markForCheck(); lastFixture!.detectChanges();
    expect(el.querySelector('.text-box .m')!.textContent!.trim()).toBe('1.Sf3');
    expect(el.querySelector('.feedback.learn')!.textContent).toContain('Merke: Sf3');
  });

  it('richtiger Zug: kein Rückmeldungs-Kasten (nur der Zähler); geduldeter Zug behält seinen', async () => {
    await render('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 e5 2. Nf3 *');
    const fixture = lastFixture!;
    const s = (fixture.componentInstance as unknown as { session: { phase: string; outcome: string } }).session;
    s.phase = 'FEEDBACK'; s.outcome = 'correct';
    fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck(); fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.feedback')).toBeNull();
    s.outcome = 'tolerated';
    fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck(); fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.feedback.tolerated')).not.toBeNull();
  });

  it('Linie fertig: keine Zugaufforderung, „Nächste Linie“ steht vor der Nachbetrachtung', async () => {
    const el = await render('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 e5 2. Nf3 *');
    const s = (lastFixture!.componentInstance as unknown as { session: { phase: string; currentPly: number } }).session;
    s.phase = 'LINE_DONE'; s.currentPly = 3;
    lastFixture!.componentRef.injector.get(ChangeDetectorRef).markForCheck(); lastFixture!.detectChanges();
    expect(el.querySelector('.prompt')).toBeNull();
    const weiter = el.querySelector('.comment-hold button')!;
    expect(weiter.compareDocumentPosition(el.querySelector('.line-done')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Abschluss: nach einer einzelnen Linie heißt es nicht „Alle Linien gelernt“', async () => {
    const line = (moves: string) => `[Event "Rep"]\n[White "x"]\n[Black "Chapter A"]\n\n${moves} *`;
    const done = async (pgn: string) => {
      const el = await render(pgn), trainer = lastFixture!.componentInstance as unknown as { s: { phase: string } };
      trainer.s.phase = 'DONE';
      lastFixture!.componentRef.injector.get(ChangeDetectorRef).markForCheck(); lastFixture!.detectChanges();
      const text = el.querySelector('.learn-done')!.textContent!.trim();
      TestBed.resetTestingModule();
      return text;
    };
    expect(await done(line('1. e4 e5 2. Nf3'))).toBe('repertoireTrainer.learnDoneOne');
    expect(await done(line('1. e4 e5 2. Nf3') + '\n\n' + line('1. d4 d5 2. c4'))).toBe('repertoireTrainer.learnDone');
  });

  it('Weitertippen: am Touchgerät ein Satz ohne Tasten (d15-rk-trainer-tastaturhinweis-handy)', async () => {
    const el = await render('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 e5 2. Nf3 *');
    const visible = (finger: boolean) => inFrame(el, 390, root => Array.from(root.querySelectorAll('.tap-hint'))
      .filter(p => getComputedStyle(p).display !== 'none').map(p => p.textContent!.trim()), 844, finger);
    const s = (lastFixture!.componentInstance as unknown as { session: { phase: string; outcome: string; currentPly: number; reviewPly: number } }).session;
    const refresh = () => { lastFixture!.componentRef.injector.get(ChangeDetectorRef).markForCheck(); lastFixture!.detectChanges(); };
    s.phase = 'FEEDBACK'; s.outcome = 'tolerated'; refresh();
    expect(visible(false)).toEqual(['repertoireTrainer.tapToContinue']);
    expect(visible(true)).toEqual(['repertoireTrainer.tapToContinueTouch']);

    s.phase = 'LINE_DONE'; s.currentPly = 3; s.reviewPly = 3; refresh();
    expect(visible(false)).withContext('am Handy ohne Tasten').toEqual([]);
    expect(visible(true)).toEqual(['repertoireTrainer.pressToContinueTouch']);
  });

  it('Meldungssymbol wird nicht gestaucht, wenn der Satz umbricht (d15-rk-trainer-meldungssymbol-gequetscht)', async () => {
    const el = await render('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 e5 2. Nf3 *');
    const s = (lastFixture!.componentInstance as unknown as { session: { phase: string; outcome: string } }).session;
    s.phase = 'FEEDBACK'; s.outcome = 'tolerated';
    lastFixture!.componentRef.injector.get(ChangeDetectorRef).markForCheck(); lastFixture!.detectChanges();
    const p = el.querySelector('.feedback.tolerated p') as HTMLElement;
    p.lastChild!.textContent = ' Nicht im Repertoire – nochmal versuchen oder Lösung zeigen.';
    p.style.width = '260px';
    expect(p.offsetHeight).withContext('zweizeilig').toBeGreaterThan(30);
    expect(p.querySelector('mat-icon')!.getBoundingClientRect().width).toBe(24);
  });

  it('ein PGN-Platzhalter „?" als Linienname erscheint nicht', async () => {
    const el = await render('[Event "?"]\n[White "?"]\n[Black "?"]\n\n1. e4 e5 2. Nf3 *');
    expect(el.querySelector('.learn-head')!.textContent).not.toContain('?');
    expect(el.querySelector('.title-chapter')).toBeNull();
  });

  it('Portion lesen: der Text endet mit der Portion, der Hauptknopf nennt die Zahl der Züge, danach wächst derselbe Text beim Spielen', async () => {
    saveLearnSettings({ ...DEFAULT_LEARN_SETTINGS, size: 2 });
    const el = await render('[Event "Rep"]\n[White "x"]\n[Black "Chapter A"]\n\n1. e4 {Zentrum.} e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 *'), f = lastFixture!;
    localStorage.removeItem(LEARN_SETTINGS_KEY);
    f.detectChanges();
    const text = () => [...el.querySelectorAll('app-reading-moves .m')].map(m => m.textContent!.trim());
    expect([!!el.querySelector('app-reading-view'), text()]).toEqual([true, ['1.e4', '1…e5', '2.Nf3']]);
    expect(el.querySelector('.reading-next')!.textContent).toContain('repertoireTrainer.playMoves');
    expect([...el.querySelectorAll('.portions i')].map(i => i.className)).toEqual(['now', '']);
    el.querySelector<HTMLButtonElement>('.reading-next')!.click(); f.detectChanges();
    expect([f.componentInstance.phase, text(), !!el.querySelector('.show-move')]).toEqual(['PLAYING', [], true]);
  });

  it('Alternativen stehen in der Reihenfolge des Repertoires, nicht nach Zahl der Linien', async () => {
    const kopf = '[Event "Rep"]\n[White "x"]\n[Black "Chapter A"]\n\n';
    const el = await render(['1. d4 d5', '1. e4 e5', '1. e4 c5', '1. e4 e6', '1. c4 e5'].map(m => `${kopf}${m} *\n`).join('\n'));
    expect([...el.querySelectorAll('.branch-move')].map(b => b.getAttribute('aria-label')!.split(':')[0].replace(/^1\.\s*/, ''))).toEqual(['d4', 'e4', 'c4']);
  });

  it('viele Alternativen: die ersten und die eigene, der Rest auf Knopfdruck', async () => {
    const kopf = '[Event "Rep"]\n[White "x"]\n[Black "Chapter A"]\n\n';
    const firsts = ['e4', 'd4', 'c4', 'Nf3', 'g3', 'b3', 'f4', 'Nc3', 'e3', 'd3'];
    const el = await render(firsts.map(m => `${kopf}1. ${m} *\n`).join('\n')), f = lastFixture!;
    const moves = () => el.querySelectorAll('.branch-move').length, more = () => el.querySelector<HTMLButtonElement>('app-line-branches .more')!;
    const few = f.componentInstance.phone() ? 4 : 6;
    expect([moves(), more().textContent!.trim(), !!el.querySelector('[aria-current].branch-move')]).toEqual([few, '+' + (10 - few), true]);
    more().click(); f.detectChanges();
    expect(moves()).toBe(10);
    more().click(); f.detectChanges();
    expect(moves()).toBe(few);
  });
});

/** Design-Runde d3: Kopfleiste und Leerzustand des Trainers. */
describe('RepertoireTrainerComponent Kopf + Leerzustand (d3)', () => {
  afterEach(() => {
    localStorage.removeItem('rookhub_rep_train_chaptercolor_1'); localStorage.removeItem('rookhub_rep_train_freq_order');
    document.querySelectorAll('.cdk-overlay-container').forEach(o => o.innerHTML = '');
  });

  /** Ein fälliger Pool-Eintrag für die Linie 1.e4 e5 2.Nf3 — sonst ist der Trainer im Leerzustand. */
  let lastFixture: ComponentFixture<RepertoireTrainerComponent>;
  const DUE = [{ lineKey: lineKeyFromSans(['e4', 'e5', 'Nf3']), level: 1, reps: 1, lapses: 0,
    dueAt: new Date(Date.now() - 3_600_000).toISOString(), lastReviewedAt: null, inPool: true, paused: false }];

  async function renderQuiz(name: string | null, states: unknown[] = []): Promise<HTMLElement> {
    localStorage.setItem('rookhub_rep_train_chaptercolor_1', JSON.stringify({ 'Chapter A': 'w' }));
    await TestBed.configureTestingModule({
      imports: [RepertoireTrainerComponent],
      providers: [
        { provide: OfflineQueueService, useValue: { enqueue: () => true } },   // der echte Dienst hält whenStable() 4 s auf
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => '1' }, queryParamMap: { get: () => null } } } },
        { provide: RepertoireTrainingService, useValue: {
          getPgn: () => of('[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 e5 2. Nf3 *'),
          getLineStates: () => of(states), getRepertoireName: () => of(name),
        } },
        { provide: StockfishService, useValue: { init: () => Promise.resolve(), getEval: () => Promise.resolve('') } },
        { provide: RepertoireExplorerService, useValue: { run: () => EMPTY, effectiveSettings: () => of(DEFAULT_EXPLORER_SETTINGS) } },
      ],
    }).compileComponents();
    localStorage.setItem('rookhub_rep_train_freq_order', '0');
    const fixture = lastFixture = TestBed.createComponent(RepertoireTrainerComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  // d3-rk-trainer-symbolknoepfe-ohne-text; seit 0.996.0 statt des Umschalters „Häufigste zuerst“ der Knopf „Reihenfolge“
  it('die Reihenfolge ist ein beschrifteter Knopf mit der geltenden Reihenfolge; Einstellungen und Zurücksetzen liegen im ⋮', async () => {
    const el = await renderQuiz(null, DUE);
    const order = el.querySelector('.bar .order-btn')!;
    expect(order.textContent).toContain('repertoire.trainOrder.option.leastTrained');   // Vorgabe, nichts gewählt
    expect(order.getAttribute('aria-label')).toBe('repertoire.trainOrder.title: repertoire.trainOrder.option.leastTrained');
    expect(order.hasAttribute('aria-pressed')).toBeFalse();                             // kein Umschalter mehr
    expect(order.querySelector('mat-icon')!.textContent!.trim()).toBe('sort');
    const icons = Array.from(el.querySelectorAll('.bar > button mat-icon')).map(i => i.textContent!.trim());
    expect(icons).not.toContain('trending_up');
    expect(icons).not.toContain('restart_alt');   // der Reset steht nicht offen in der Leiste
    expect(icons).not.toContain('tune');
    expect(el.querySelector('.bar > button.more')!.getAttribute('aria-label')).toBe('common.moreActions');
  });

  // d3-rk-trainer-leer-zwei-aktionen
  it('Leerzustand: genau eine Aktion; Titel = Name des Repertoires', async () => {
    const el = await renderQuiz('Schwarz-Repertoire');
    const actions = el.querySelectorAll('mat-card.msg .msg-actions a, mat-card.msg .msg-actions button');
    expect(actions.length).toBe(1);
    expect(el.querySelector('mat-card.msg')!.textContent).not.toContain('repertoireTrainer.manageLines');
    expect(el.querySelector('.bar .rep-name')!.textContent!.trim()).toBe('Schwarz-Repertoire');
    expect(el.querySelector('.bar .title-kind')!.textContent!.trim()).toBe('repertoireTrainer.title');
  });

  // d4-rk-trainer-leerzustand-bedienelemente
  it('Leerzustand: kein Knopf „Reihenfolge“, im ⋮ kein „Fortschritt zurücksetzen“ (Übungszyklen bleiben)', async () => {
    const el = await renderQuiz('Leer');
    expect(el.querySelector('.bar .order-btn')).toBeNull();
    const more = el.querySelector('.bar > button.more') as HTMLButtonElement;
    expect(more).not.toBeNull();
    more.click();
    lastFixture.detectChanges();
    await lastFixture.whenStable();
    const menu = document.querySelector('.mat-mdc-menu-panel');
    expect(menu).not.toBeNull();
    expect(menu!.querySelector('.reset-item')).toBeNull();
    expect(menu!.textContent).toContain('srConfig.title');
  });

  // d5-rk-trainer-mobil-menue-eigene-zeile + d5-rk-trainer-mobile-menue-eigene-zeile
  it('Leerzustand am Handy: das ⋮ steht in der Titelzeile, nicht allein in einer dritten Zeile', async () => {
    const el = await renderQuiz('Leer');
    expect(el.querySelector('.bar > button.more')!.classList).toContain('more-solo');
    const css = ((RepertoireTrainerComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles)
      .join('\n').replace(/%NS%/g, '').replace(/\s/g, '');
    const at = css.indexOf('@media(max-width:599.98px)');
    expect(at).toBeGreaterThan(-1);
    const media = css.slice(at, css.indexOf('}}', at));
    // Kein `order`/`margin-left` fürs ⋮ am Handy: es bleibt vor der Moduswahl (order 1) in der Titelzeile.
    expect(media).toContain('.mode-toggle[_ngcontent-%COMP%]{order:1');
    expect(media).not.toContain('.more');
  });

  it('mit Linien im Pool sind der Knopf „Reihenfolge“ und „Fortschritt zurücksetzen“ da', async () => {
    const el = await renderQuiz('Voll', DUE);
    expect(el.querySelector('.bar .order-btn')).not.toBeNull();
    expect(el.querySelector('.bar > button.more')!.classList).not.toContain('more-solo');
    (el.querySelector('.bar > button.more') as HTMLButtonElement).click();
    lastFixture.detectChanges();
    await lastFixture.whenStable();
    expect(document.querySelector('.mat-mdc-menu-panel .reset-item')).not.toBeNull();
  });

  // d4-rk-trainer-titel-handy-gekuerzt + d4-rk-trainer-title-truncated-mobile
  it('Name vor Zusatz: der leise „Repertoire-Trainer“ schrumpft zuerst, der Name bleibt voll', async () => {
    const el = await renderQuiz('Weiß: Italienisch + Abtausch');
    const title = el.querySelector('.bar .title') as HTMLElement;
    title.style.flex = '0 0 330px';
    title.style.width = '330px';
    document.body.appendChild(el);
    try {
      const name = el.querySelector('.bar .rep-name') as HTMLElement;
      const kind = el.querySelector('.bar .title-kind') as HTMLElement;
      expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth + 1);   // Name nicht gekürzt
      expect(kind.scrollWidth).toBeGreaterThan(kind.clientWidth);           // Zusatz mit „…“
    } finally {
      el.remove();
    }
  });

  it('unter 900 px steht nur der Name (Zusatz nur für Bildschirmleser)', () => {
    const css = ((RepertoireTrainerComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles)
      .join('\n').replace(/%NS%/g, '').replace(/\s/g, '');
    const at = css.indexOf('@media(max-width:899.98px)');
    expect(at).toBeGreaterThan(-1);
    const media = css.slice(at, css.indexOf('}}', at));
    const block = media.slice(media.indexOf('.title-kind'));
    expect(media).toContain('.title-kind');
    expect(block).toContain('position:absolute');
    expect(block).toContain('clip-path:inset(50%)');
    expect(block).not.toContain('display:none');
  });

  it('ohne Namen bleibt der bisherige Titel', async () => {
    const el = await renderQuiz(null);
    expect(el.querySelector('.bar .rep-name')).toBeNull();
    expect(el.querySelector('.bar .title')!.textContent).toContain('repertoireTrainer.title');
  });
});

/** Brettgröße des Trainers (UI-Sweep a1). Karma läuft 1 400 px breit — Media-Query-Regeln als CSS-Text geprüft. */
describe('RepertoireTrainerComponent Brettgröße (a1)', () => {
  const css = ((RepertoireTrainerComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles)
    .join('\n').replace(/%NS%/g, '').replace(/\s/g, '');
  function block(media: string): string {
    const at = css.indexOf(media);
    expect(at).withContext(media).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf('}}', at) + 2);
  }

  // a1-rk-trainer-brett-hoehe, b1-rk-trainer-brett-1920
  it('ein und zwei Bretter: die Leseansicht nimmt genau dieselben Maße', () => {
    const w = block('@media(min-width:900px){[_nghost');
    expect(w).toContain('--boards:calc(2*var(--trainer-board)+16px)');
    // Über zwei Brettern steht je eine Namenszeile; ohne sie im Abzug rollte die Seite um ein paar Pixel.
    expect(w).toContain('--used:324px');
    expect(css).toMatch(/app-reading-view(\[[^\]]*\])?\{--reading-board:var\(--trainer-board\);--reading-boards:var\(--boards\)/);
    expect(css).toMatch(/\.play(\[[^\]]*\])?,app-reading-view(\[[^\]]*\])?\{min-height:calc\(100vh-196px\)/);
  });

  it('einspaltig: am Handy volle Inhaltsbreite, am Tablet bis Fensterhöhe − 540 px (Kommentar und Knopf über der Falz)', () => {
    expect(css).toContain('--trainer-board:100%');
    expect(css).toMatch(/@media\(min-width:600px\)and\(max-width:899\.98px\)\{[^{]*\{--trainer-board:max\(300px,(calc\()?100vh-540px\)?\)/);
  });

  // a1-rk-trainer-ultrawide-brett
  it('ab 2400 px dürfen beide Bretter größer werden', () => {
    expect(css).toMatch(/@media\(min-width:2400px\)\{[^{]*\{--page:min\(96vw,2560px\);--board-max:1080px;--two-max:1080px/);
  });
});

/** G3-003: ein Ladefehler ohne Offline-Kopie ist kein leerer Übungspool. */
describe('RepertoireTrainerComponent Ladefehler (G3-003)', () => {
  async function render(getPgn: () => unknown): Promise<ComponentFixture<RepertoireTrainerComponent>> {
    await TestBed.configureTestingModule({
      imports: [RepertoireTrainerComponent],
      providers: [
        { provide: OfflineQueueService, useValue: { enqueue: () => true } },   // der echte Dienst hält whenStable() 4 s auf
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => '990003' }, queryParamMap: { get: () => null } } } },
        { provide: RepertoireTrainingService, useValue: { getPgn, getLineStates: () => of([]) } },
        { provide: StockfishService, useValue: { init: () => Promise.resolve(), getEval: () => Promise.resolve('') } },
        { provide: RepertoireExplorerService, useValue: { run: () => EMPTY, effectiveSettings: () => of(DEFAULT_EXPLORER_SETTINGS) } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireTrainerComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('Serverfehler: app-load-error statt „Noch keine Linien“, kein „Alle in den Pool“; Erneut lädt nach', async () => {
    let fail = true;
    const pgn = '[Event "Rep"]\n[White "1.e4"]\n[Black "Chapter A"]\n\n1. e4 e5 2. Nf3 *';
    const getPgn = jasmine.createSpy('getPgn').and.callFake(() =>
      fail ? throwError(() => new HttpErrorResponse({ status: 500 })) : of(pgn));
    const fixture = await render(getPgn);
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.textContent).not.toContain('repertoireTrainer.nothingInPool');
    expect(el.textContent).not.toContain('repertoireTrainer.addAllToPool');

    fail = false;
    (el.querySelector('app-load-error button.retry') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(getPgn).toHaveBeenCalledTimes(2);
    expect(el.querySelector('app-load-error')).toBeNull();
  });

  it('leeres Repertoire: kein „Alle Linien in den Pool“', async () => {
    const fixture = await render(() => of(''));
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('repertoireTrainer.nothingInPool');
    expect(el.textContent).not.toContain('repertoireTrainer.addAllToPool');
  });

  it('404/403: eigener Text „gibt es nicht (mehr)“, ohne Erneut-Knopf und ohne Pool-Knopf', async () => {
    const fixture = await render(() => throwError(() => new HttpErrorResponse({ status: 404 })));
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.load-missing')?.textContent).toContain('repertoireTrainer.notAvailable');
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.textContent).not.toContain('repertoireTrainer.addAllToPool');
  });
});
