import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { RepertoireTreeComponent } from './repertoire-tree.component';
import { MoveTreeService } from './move-tree.service';
import { setSanNotation } from '../../shared/chess/san-notation';
import { useRealTranslations } from '../../testing/real-translations';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';

describe('RepertoireTreeComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [RepertoireTreeComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireTreeComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  async function render(popularity: any, note: string | null = null) {
    await TestBed.configureTestingModule({
      imports: [RepertoireTreeComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const tree = new MoveTreeService();
    tree.buildTree('[Event "a"]\n\n1. e4 e5 *\n\n[Event "b"]\n\n1. b4 d5 *\n');
    const fixture = TestBed.createComponent(RepertoireTreeComponent);
    fixture.componentRef.setInput('children', tree.children);
    fixture.componentRef.setInput('popularity', popularity);
    fixture.componentRef.setInput('popularityNote', note);
    fixture.detectChanges();
    return fixture;
  }

  const START_STATS = {
    status: 'ok', retryAfterSeconds: null, source: 'local', database: 'masters',
    total: 1000, white: 0, draws: 0, black: 0, opening: null, eco: null,
    moves: [{ uci: 'e2e4', san: 'e4', games: 440, white: 0, draws: 0, black: 0, averageRating: null, opening: null, eco: null }],
  };

  function itemFor(fixture: any, san: string): HTMLElement {
    return (Array.from(fixture.nativeElement.querySelectorAll('.child-item')) as HTMLElement[])
      .find(i => i.querySelector('.child-san')!.textContent!.trim() === san)!;
  }
  const rowFor = (fixture: any, san: string): HTMLElement => itemFor(fixture, san).closest('.child-row')!;

  it('shows how often each move is played in this position — also for the own first move', async () => {
    const fixture = await render(START_STATS);
    expect(itemFor(fixture, 'e4').querySelector('.child-pop')!.textContent).toContain('44');
    // 1.b4 führt der Explorer hier nicht: kaum gespielt.
    expect(itemFor(fixture, 'b4').querySelector('.child-pop')!.textContent).toContain('—');
    expect(fixture.nativeElement.querySelector('.pop-source').textContent).toContain('repertoire.tree.popFrom');
  });

  it('without statistics no numbers; a note is shown instead of the source line', async () => {
    const fixture = await render(null, 'repertoire.tree.popToken');
    expect(fixture.nativeElement.querySelector('.child-pop')).toBeNull();
    expect(fixture.nativeElement.querySelector('.pop-source.note').textContent).toContain('repertoire.tree.popToken');
  });

  it('Balken Weiß/Remis/Schwarz nur mit Eingang und Zahlen', async () => {
    const [e4] = START_STATS.moves;
    const fixture = await render({ ...START_STATS, moves: [{ ...e4, white: 50, draws: 33, black: 17 }] });
    expect(fixture.nativeElement.querySelector('.child-results')).toBeNull();

    fixture.componentRef.setInput('resultBars', true);
    fixture.detectChanges();
    const bar = itemFor(fixture, 'e4').querySelector('.child-results')!;
    expect((Array.from(bar.querySelectorAll('.part')) as HTMLElement[]).map(s => [s.style.width, s.querySelector('.short')!.textContent])).toEqual([['50%', '50'], ['33%', '33'], ['17%', '17']]);
    expect(bar.getAttribute('role')).toBe('img');
    expect(bar.getAttribute('aria-label')).toBe('repertoire.tree.resultsLabel');
    expect(itemFor(fixture, 'b4').querySelector('.child-results')).withContext('ohne Zahlen').toBeNull();

    fixture.componentRef.setInput('popularity', START_STATS);   // Partien ohne Ergebnis
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.child-results')).toBeNull();
  });

  it('nennt auf Wunsch die Zahl der Partien und das Jahr der letzten', async () => {
    const e4 = START_STATS.moves.find(m => m.san === 'e4')!;
    const fixture = await render({ ...START_STATS, moves: [{ ...e4, games: 1, lastYear: '2024' }] });
    expect(fixture.nativeElement.querySelector('.child-games')).toBeNull();

    fixture.componentRef.setInput('twoLines', true);
    fixture.detectChanges();
    const text = () => rowFor(fixture, 'e4').querySelector('.child-games')!.textContent!.replace(/\s+/g, ' ').trim();
    expect(text()).toBe('repertoire.tree.gamesOne · repertoire.tree.lastPlayed');
    expect(rowFor(fixture, 'b4').querySelector('.child-games')).withContext('ohne Partien').toBeNull();

    fixture.componentRef.setInput('popularity', START_STATS);   // Explorer: kein Jahr
    fixture.detectChanges();
    expect(text()).toBe('repertoire.tree.games');
  });

  it('Bewertung: eigene Spalte aus Sicht von Weiß, Antippen zeigt Engine und Tiefe, ohne den Zug zu spielen', async () => {
    const fixture = await render(null);
    fixture.componentRef.setInput('children', ['e4', 'b4', 'g4', 'a3', 'h4'].map(san => ({ san, count: 1 })));
    fixture.componentRef.setInput('twoLines', true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.child-eval, .eval-open, .with-eval')).toBeNull();
    fixture.componentRef.setInput('evaluations', new Map<string, unknown>([
      ['e4', { cp: 34, depth: 24, source: 'browser', engine: 'Stockfish 18' }], ['b4', { cp: -70, depth: 30, source: 'analysis' }],
      ['g4', { mate: 3, depth: 20, source: 'analysis' }], ['a3', null]]));
    fixture.detectChanges();
    const field = (san: string) => rowFor(fixture, san).querySelector('.child-eval');
    expect(field('e4')!.textContent).toMatch(/^\+0[.,]34$/);
    expect(field('e4')!.classList).toContain('even');
    expect(field('e4')!.className).not.toMatch(/white|black/);
    expect(field('b4')!.textContent).toMatch(/^−0[.,]70$/);
    expect(field('b4')!.classList).toContain('black');
    expect(field('g4')!.textContent).toBe('#3');
    expect(field('g4')!.classList).toContain('white');
    expect(field('a3')!.classList).toContain('running');
    expect(field('h4')).toBeNull();
    const played = jasmine.createSpy('played');
    fixture.componentInstance.nodeSelected.subscribe(played);
    const open = rowFor(fixture, 'e4').querySelector<HTMLButtonElement>('.eval-open')!;
    const at = open.getBoundingClientRect(), box = field('e4')!.getBoundingClientRect();
    expect(at.height).toBeGreaterThanOrEqual(44);
    expect(at.left <= box.left && at.right >= box.right).withContext('liegt über dem Feld').toBeTrue();
    open.click();
    fixture.detectChanges();
    expect(rowFor(fixture, 'e4').querySelector('.eval-detail')!.textContent).toBe('repertoire.tree.evalBrowser');
    expect(open.getAttribute('aria-expanded')).toBe('true');
    expect(played).not.toHaveBeenCalled();
    fixture.componentRef.setInput('evaluations', new Map([['e4', { cp: 34, depth: 24, source: 'lichess', engine: 'Stockfish' }]]));
    fixture.detectChanges();
    expect(rowFor(fixture, 'e4').querySelector('.eval-detail')!.textContent).toBe('repertoire.tree.evalLichess');
  });

  it('zwei Zeilen: Linien und Trend stehen unter dem Zug, der Trend ersetzt die Partienzahl', async () => {
    const fixture = await render(START_STATS);
    expect(itemFor(fixture, 'e4').querySelector('.child-count')).withContext('eine Zeile').not.toBeNull();
    fixture.componentRef.setInput('twoLines', true);
    fixture.componentRef.setInput('trends', new Map([['e4', { from: 19.4, to: 27.6 }]]));
    fixture.detectChanges();
    expect(itemFor(fixture, 'e4').querySelector('.child-count')).toBeNull();
    const row = rowFor(fixture, 'e4');
    expect(row.querySelector('.child-origin .child-count')).not.toBeNull();
    expect(row.querySelector('.child-trend')!.textContent).toContain('↑');
    expect(row.querySelector('.child-trend')!.getAttribute('aria-label')).toBe('repertoire.tree.trendLabel');
    expect(row.querySelector('.child-games')).toBeNull();
    expect(rowFor(fixture, 'b4').querySelector('.child-trend')).toBeNull();
    expect(fixture.componentInstance.trendOf({ san: 'e4' } as any)).toEqual({ up: true, from: '19', to: '28' });
  });

  it('zwei Zeilen: auch ein Tipp auf die untere Zeile führt den Zug aus', async () => {
    const fixture = await render(START_STATS);
    fixture.componentRef.setInput('twoLines', true);
    fixture.detectChanges();
    const chosen: string[] = [];
    fixture.componentInstance.nodeSelected.subscribe(san => chosen.push(san));
    const count = rowFor(fixture, 'e4').querySelector('.child-origin .child-count')!;
    count.scrollIntoView();
    const box = count.getBoundingClientRect();
    (document.elementFromPoint(box.left + 2, box.top + 4) as HTMLElement).click();
    expect(chosen).toEqual(['e4']);
  });

  it('mit Figurensymbolen nennt das aria-label der Zeile auch den Balken (es überdeckt dessen eigenes)', async () => {
    const [e4] = START_STATS.moves;
    setSanNotation('figurine');
    try {
      const fixture = await render({ ...START_STATS, moves: [{ ...e4, white: 50, draws: 33, black: 17 }] });
      expect(itemFor(fixture, 'e4').getAttribute('aria-label')).not.toContain('resultsLabel');
      fixture.componentRef.setInput('resultBars', true);
      fixture.detectChanges();
      expect(itemFor(fixture, 'e4').getAttribute('aria-label')).toContain('repertoire.tree.resultsLabel');
      expect(itemFor(fixture, 'b4').getAttribute('aria-label')).withContext('ohne Zahlen').not.toContain('resultsLabel');
    } finally { setSanNotation('language'); }
  });

  it('mit Figurensymbolen nennt das aria-label auch das Zugzeichen', async () => {
    setSanNotation('figurine');
    try {
      const fixture = await render(null);
      const before = itemFor(fixture, 'e4').getAttribute('aria-label')!;
      fixture.componentRef.setInput('marks', new Map([['e4', { sign: '!?', evaluation: null, split: [] }]]));
      fixture.detectChanges();
      expect(itemFor(fixture, 'e4!?').getAttribute('aria-label')).toBe(before.replace('e4', 'e4!?'));
      expect(itemFor(fixture, 'b4').getAttribute('aria-label')).not.toContain('!?');
    } finally { setSanNotation('language'); }
  });

  it('zwei Zeilen: das Bewertungszeichen liegt über dem Zugfeld, sonst käme sein Hinweis nie', async () => {
    const fixture = await render(START_STATS);
    fixture.componentRef.setInput('twoLines', true);
    fixture.componentRef.setInput('marks', new Map([['e4', { sign: null, evaluation: '±', split: [] }]]));
    fixture.detectChanges();
    const judgement = rowFor(fixture, 'e4').querySelector('.child-judgement')!;
    expect(getComputedStyle(judgement).fontFamily).toContain('RookHub Symbols');
    judgement.scrollIntoView();
    const box = judgement.getBoundingClientRect();
    expect(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)).toBe(judgement);
  });

  it('a position without games says so', async () => {
    const fixture = await render({ ...START_STATS, total: 0, moves: [] });
    expect(fixture.nativeElement.querySelector('.child-pop')).toBeNull();
    expect(fixture.nativeElement.querySelector('.pop-source').textContent).toContain('repertoire.tree.popNone');
  });
});

describe('RepertoireTreeComponent Herkunft (Gesamtbaum)', () => {
  const src = (id: number, count: number, transposition = false) => ({ id, name: `Rep ${id}`, count, transposition });

  async function render(children: object[], inputs: Record<string, unknown> = {}) {
    await TestBed.configureTestingModule({
      imports: [RepertoireTreeComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireTreeComponent);
    fixture.componentRef.setInput('children', children);
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('ohne Angaben zur Herkunft bleibt die Liste, wie sie war', async () => {
    const { el } = await render([{ san: 'Nf3', count: 2 }], { breadcrumbs: [{ san: 'd4', depth: 1 }] });
    expect(el.querySelector('.child-origin')).toBeNull();
    expect(el.querySelector('.has-origin')).toBeNull();
    expect(el.querySelector('.child-san')!.textContent).toBe('Nf3');
    expect(el.querySelector('.filter-lines-btn')).not.toBeNull();
  });

  it('ein Repertoire: der Name; Zugumstellung und reine Variante stehen als Text da', async () => {
    const { el } = await render([
      { san: 'e4', count: 1, sources: [src(1, 1)] },
      { san: 'd4', count: 1, transposition: true, sources: [src(2, 1, true)] },
      { san: 'c4', count: 1, variationOnly: true, sources: [src(3, 1)] },
    ]);
    const rows = Array.from(el.querySelectorAll('.child-origin')).map(r => r.textContent!);
    expect(rows[0].trim()).toBe('Rep 1');
    expect(rows[1]).toContain('repertoire.tree.transposition');
    expect(rows[1]).toContain('repertoire.tree.continuesIn');
    expect(rows[2]).toContain('repertoire.tree.variationOnly');
    expect(el.querySelectorAll('.child-item.variation-only').length).toBe(1);
  });

  it('mehrere Repertoires: der Knopf klappt die Liste auf und wählt den Zug nicht', async () => {
    const { fixture, el } = await render([{ san: 'e4', count: 3, sources: [src(1, 2), src(2, 1, true)] }]);
    const selected = jasmine.createSpy('nodeSelected');
    fixture.componentInstance.nodeSelected.subscribe(selected);
    const toggle = el.querySelector('.origin-toggle') as HTMLButtonElement;
    expect(toggle.closest('.child-item')).withContext('kein Knopf im Knopf').toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const items = Array.from(el.querySelectorAll('.origin-list li')).map(li => li.textContent!);
    expect(items.length).toBe(2);
    expect(items[0]).not.toContain('repertoire.tree.transposition');
    expect(items[1]).toContain('repertoire.tree.transposition');
    expect(selected).not.toHaveBeenCalled();

    fixture.componentRef.setInput('breadcrumbs', [{ san: 'd4', depth: 1 }]);
    fixture.detectChanges();
    expect(el.querySelector('.origin-list')).withContext('andere Stellung, gleicher Zug').toBeNull();
  });

  it('schmale Spalte: „eigene“ schrumpft auf das Symbol, die Partienzahl bleibt in der Zeile der Linien (d16)', async () => {
    const { fixture, el } = await render([{ san: 'e4', count: 8, own: true, sources: [src(1, 5), src(2, 3)] }], { twoLines: true, popularity: {
      status: 'ok', source: 'lichess', database: 'lichess', total: 557_200_000, white: 0, draws: 0, black: 0,
      moves: [{ uci: 'e2e4', san: 'e4', games: 557_200_000, white: 0, draws: 0, black: 0 }] } });
    await useRealTranslations('de');
    fixture.detectChanges();
    const top = (sel: string) => { const r = el.querySelector(sel)!.getBoundingClientRect(); return r.top + r.height / 2; };
    el.style.width = '344px';
    expect(Math.abs(top('.child-count') - top('.child-games'))).toBeLessThanOrEqual(4);
    expect(el.querySelector('.own-text')!.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    expect(el.querySelector('.mark.own')!.textContent).withContext('für Vorleser').toContain('eigene');
    el.style.width = '400px';
    expect(el.querySelector('.own-text')!.getBoundingClientRect().width).toBeGreaterThan(20);
  });

  it('verschiedene Urteile: kein Zeichen am Zug, der Knopf nennt, wer was schreibt', async () => {
    const mark = { sign: null, evaluation: null, split: [{ text: '!', repertoires: 'A, C' }, { text: '?!', repertoires: 'B' }] };
    const { fixture, el } = await render([{ san: 'Qc2+', count: 3, sources: [src(1, 2)] }], { marks: new Map([['Qc2', mark]]) });
    const selected = jasmine.createSpy('nodeSelected');
    fixture.componentInstance.nodeSelected.subscribe(selected);
    expect(el.querySelector('.child-san')!.textContent).toBe('Qc2+');
    expect(el.querySelector('.child-judgement')).toBeNull();
    (el.querySelector('.split-toggle') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(Array.from(el.querySelectorAll('.split-list li')).map(li => li.textContent)).toEqual(['!A, C', '?!B']);
    expect(selected).not.toHaveBeenCalled();
  });

  it('⚙ an der Statistikzeile nur auf Wunsch, auch neben einem Hinweis', async () => {
    await TestBed.configureTestingModule({
      imports: [RepertoireTreeComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireTreeComponent);
    const clicked = jasmine.createSpy('statsSettings');
    fixture.componentInstance.statsSettings.subscribe(clicked);
    fixture.componentRef.setInput('popularityNote', 'repertoire.tree.popToken');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.pop-settings')).toBeNull();
    fixture.componentRef.setInput('statsButton', true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.pop-source.note').textContent).toContain('repertoire.tree.popToken');
    fixture.nativeElement.querySelector('.pop-settings').click();
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it('Seite kann Linienknopf und Leersatz selbst übernehmen', async () => {
    const { el } = await render([], { breadcrumbs: [{ san: 'd4', depth: 1 }], linesButton: false, emptyKey: null });
    expect(el.querySelector('.filter-lines-btn')).toBeNull();
    expect(el.querySelector('.empty-state')).toBeNull();
  });
});

describe('RepertoireTreeComponent Pfadzeile (d12-rk-baum-start-trennlinie-dunkel-weiss)', () => {
  it('Trennlinie unter „Start“ als currentColor-Mischung, keine feste helle Farbe', () => {
    const css = ((RepertoireTreeComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ');
    expect(css).not.toContain('#e0e0e0');
    expect(css).toMatch(/\.breadcrumbs[^{]*\{[^}]*border-bottom: 1px solid color-mix\(in srgb, currentColor 12%, transparent\)/);
  });
});

describe('RepertoireTreeComponent Design-Durchsicht d15', () => {
  it('zwei Zeilen: die Linienzahl ist so gut lesbar wie die Herkunft (≥ 4,5:1), auch beim Datenbankzug', () => {
    for (const dark of [false, true]) {
      const was = setDarkTheme(dark);
      const cleanup = mountWithComponentStyles(RepertoireTreeComponent, `<div class="child-row two-lines d15"><div class="child-item database-only"></div>
        <div class="child-origin"><span class="child-count">3 Linien</span></div></div>`, 'var(--mat-sys-surface)');
      try {
        expect(textContrast(document.querySelector('.d15 .child-count')!)).withContext(dark ? 'dunkel' : 'hell').toBeGreaterThanOrEqual(4.5);
      } finally { cleanup(); setDarkTheme(was); }
    }
  });

  it('das Zahnrad der Statistikzeile ist nicht doppelt gedämpft (≥ 3:1), auch auf E-Ink (d16)', () => {
    const html = document.documentElement;
    for (const look of ['hell', 'dunkel', 'E-Ink']) {
      const was = setDarkTheme(look === 'dunkel');
      html.classList.toggle('eink', look === 'E-Ink');
      const cleanup = mountWithComponentStyles(RepertoireTreeComponent,
        '<div class="pop-source with-button"><button class="mat-mdc-icon-button pop-settings d16">x</button></div>', 'var(--mat-sys-surface)');
      try {
        expect(textContrast(document.querySelector('.pop-settings.d16')!)).withContext(look).toBeGreaterThanOrEqual(3);
      } finally { cleanup(); html.classList.remove('eink'); setDarkTheme(was); }
    }
  });

  it('die Zugliste neben dem Brett trägt den Weiterscroll-Schatten', async () => {
    await TestBed.configureTestingModule({
      imports: [RepertoireTreeComponent],
      providers: [provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(RepertoireTreeComponent);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.children-list')!.classList).toContain('rh-scroll-hint-y');
  });
});
