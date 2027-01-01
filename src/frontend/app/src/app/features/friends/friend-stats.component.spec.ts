import { buildCompareRows, buildThemeRows, compareValues } from './friend-stats.component';
import { PuzzleStatsDto, ThemeStat } from '../puzzles/puzzle.service';

describe('friend-stats comparison logic', () => {
  const stats = (over: Partial<PuzzleStatsDto>): PuzzleStatsDto => ({
    totalAttempts: 0, solved: 0, accuracy: 0, currentStreak: 0, bestStreak: 0, puzzleElo: 1500, ...over
  });

  describe('compareValues', () => {
    it('marks the higher value as the winner', () => {
      expect(compareValues(10, 5)).toBe('mine');
      expect(compareValues(5, 10)).toBe('theirs');
      expect(compareValues(7, 7)).toBe('tie');
    });
  });

  describe('buildCompareRows', () => {
    it('produces one row per metric with the correct winner', () => {
      const mine = stats({ puzzleElo: 1700, solved: 100, totalAttempts: 120, accuracy: 83, currentStreak: 5, bestStreak: 12 });
      const theirs = stats({ puzzleElo: 1600, solved: 100, totalAttempts: 150, accuracy: 90, currentStreak: 2, bestStreak: 20 });

      const rows = buildCompareRows(mine, theirs);

      expect(rows.length).toBe(6);
      expect(rows.find(r => r.label === 'stats.currentElo')!.winner).toBe('mine');     // 1700 > 1600
      expect(rows.find(r => r.label === 'stats.totalSolved')!.winner).toBe('tie');      // 100 == 100
      expect(rows.find(r => r.label === 'stats.attempts')!.winner).toBe('theirs');      // 150 > 120
      expect(rows.find(r => r.label === 'stats.accuracy')!.winner).toBe('theirs');      // 90 > 83
      expect(rows.find(r => r.label === 'stats.accuracy')!.percent).toBeTrue();
      expect(rows.find(r => r.label === 'stats.bestStreak')!.winner).toBe('theirs');    // 20 > 12
    });
  });

  describe('buildThemeRows', () => {
    const t = (theme: string, attempts: number, solved: number): ThemeStat => ({ theme, attempts, solved });

    it('unions both theme sets and computes per-side accuracy', () => {
      const mine = [t('fork', 10, 8)];          // 80%
      const theirs = [t('fork', 10, 5), t('pin', 4, 4)]; // fork 50%, pin 100%

      const rows = buildThemeRows(mine, theirs);

      const fork = rows.find(r => r.theme === 'fork')!;
      expect(fork.mine).toEqual({ acc: 80, attempts: 10 });
      expect(fork.theirs).toEqual({ acc: 50, attempts: 10 });
      expect(fork.winner).toBe('mine');

      const pin = rows.find(r => r.theme === 'pin')!;
      expect(pin.mine).toBeNull();              // only friend has data
      expect(pin.theirs).toEqual({ acc: 100, attempts: 4 });
      expect(pin.winner).toBe('tie');           // no head-to-head
    });

    it('ignores themes with zero attempts and respects the limit', () => {
      const mine: ThemeStat[] = [t('a', 0, 0), t('b', 5, 1), t('c', 9, 9), t('d', 3, 0)];
      const rows = buildThemeRows(mine, [], 2);

      expect(rows.length).toBe(2);
      expect(rows.some(r => r.theme === 'a')).toBeFalse();   // zero attempts dropped
      expect(rows[0].theme).toBe('c');                        // highest attempts first
    });
  });
});

/** UI-Sweep z1 (z1-rk-friendstats-titel): beide Karten mit gleichem, bündigem Kopf. */
describe('FriendStatsComponent Kartenköpfe', () => {
  it('gibt „Übersicht“ und „Themen-Vergleich“ denselben schlichten Kopf statt mat-card-header', async () => {
    const { TestBed } = await import('@angular/core/testing');
    const { provideRouter, ActivatedRoute, convertToParamMap } = await import('@angular/router');
    const { provideTranslateService } = await import('@ngx-translate/core');
    const { FriendStatsComponent } = await import('./friend-stats.component');
    const { FriendsService } = await import('../../core/friends.service');
    const { PuzzleService } = await import('../puzzles/puzzle.service');
    const { SnackbarService } = await import('../../core/snackbar.service');
    TestBed.configureTestingModule({
      imports: [FriendStatsComponent],
      providers: [
        provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: FriendsService, useValue: {} },
        { provide: PuzzleService, useValue: {} },
        { provide: SnackbarService, useValue: { info: () => {} } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({}) } } },
      ],
    });
    const fixture = TestBed.createComponent(FriendStatsComponent);
    fixture.detectChanges();
    // d16: Zurück als Symbolknopf vor dem Titel, auch ohne Daten.
    const back = (fixture.nativeElement as HTMLElement).querySelector('.header > a.back[href="/friends"]')!;
    expect(back.getAttribute('aria-label')).toBe('friends.stats.back');
    expect(back.nextElementSibling!.tagName).toBe('H1');
    const c = fixture.componentInstance;
    c.friend = { userId: 7, username: 'bob', displayName: null, stats: {} as PuzzleStatsDto, themes: [] } as never;
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const titles = Array.from(el.querySelectorAll('mat-card h2.card-title')).map(h => h.textContent!.trim());
    expect(titles).toEqual(['friends.stats.vsTitle', 'friends.stats.themes']);
    expect(el.querySelector('mat-card-header')).toBeNull();
  });
});

/** UI-Sweep a1: Spaltenbreiten am Handy und Breitbild-Stufe ab 2400 px. */
describe('FriendStatsComponent a1 (Spalten, Breitbild)', () => {
  async function render(width: string, username = 'bob') {
    const { TestBed } = await import('@angular/core/testing');
    const { provideRouter, ActivatedRoute, convertToParamMap } = await import('@angular/router');
    const { provideTranslateService } = await import('@ngx-translate/core');
    const { FriendStatsComponent } = await import('./friend-stats.component');
    const { FriendsService } = await import('../../core/friends.service');
    const { PuzzleService } = await import('../puzzles/puzzle.service');
    const { SnackbarService } = await import('../../core/snackbar.service');
    TestBed.configureTestingModule({
      imports: [FriendStatsComponent],
      providers: [
        provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: FriendsService, useValue: {} },
        { provide: PuzzleService, useValue: {} },
        { provide: SnackbarService, useValue: { info: () => {} } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({}) } } },
      ],
    });
    const fixture = TestBed.createComponent(FriendStatsComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = width;
    fixture.detectChanges();
    const c = fixture.componentInstance;
    c.friend = { userId: 7, username, displayName: null, stats: {} as PuzzleStatsDto, themes: [] } as never;
    c.themeRows = [{ theme: 'discoveredAttack', mine: null, theirs: { acc: 67, attempts: 3 }, winner: 'tie' }] as never;
    fixture.detectChanges();
    return { fixture, host, FriendStatsComponent };
  }

  it('a1-rk-freundesvergleich-spalte: am Handy bekommt die Themenspalte den Rest, Zahlenspalten bleiben schmal', async () => {
    // Handyfassung (.themes-phone); sie erscheint unter 600 px, gemessen wird an der Kennzahlen-Tabelle mit denselben Spalten.
    const { fixture, host } = await render('560px');
    fixture.componentInstance.rows = [{ label: 'a', mine: 1, theirs: 2, winner: 'theirs' }];
    fixture.detectChanges();
    const row = host.querySelector('.compare-card tbody tr') as HTMLElement;
    const [theme, mine, theirs] = Array.from(row.children).map(td => td.getBoundingClientRect().width);
    expect(theme).toBeGreaterThan(mine * 1.5);
    // d12: die Freundesspalte darf mit dem Namen wachsen (höchstens 11 rem), nie schmaler als „Du“.
    expect(theirs).toBeGreaterThanOrEqual(mine - 1);
    expect(theirs).toBeLessThanOrEqual(11.9 * 16 + 1);
    expect(mine).toBeLessThanOrEqual(6.75 * 16 + 1);   // Karma-Fenster 1400 px → 6.75rem (am Handy 6.25rem)
    expect(getComputedStyle(host.querySelector('td.theme-cell')!).hyphens).toBe('manual');
  });

  it('a1-rk-freundesvergleich-breit: ab 2400 px beide Karten nebeneinander in der breiten Seitenspalte', async () => {
    const { host, FriendStatsComponent } = await render('1400px');
    expect(host.querySelectorAll('.fs-cards > mat-card').length).toBe(2);
    const css = (((FriendStatsComponent as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? [])
      .join('\n').replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');
    const wide = css.match(/@media \(min-width: ?2400px\) ?\{(.*?\}) ?\}/)?.[1] ?? '';
    expect(wide).toContain('var(--page-max-width-wide, 1880px)');
    expect(wide).toMatch(/\.fs-cards ?\{[^}]*grid-template-columns: ?1fr 1fr/);
    // Unter 2400 px (Karma 1400 px) bleiben die Karten untereinander.
    const [a, b] = Array.from(host.querySelectorAll('.fs-cards > mat-card')).map(c => c.getBoundingClientRect());
    expect(b.top).toBeGreaterThanOrEqual(a.bottom);
  });
  it('d14: Anzahl in Klammern ≥ 4,5:1, auch in der hervorgehobenen Zelle, hell und dunkel', async () => {
    const { FriendStatsComponent } = await import('./friend-stats.component');
    const { mountWithComponentStyles, setDarkTheme, textContrast } = await import('../../testing/contrast');
    for (const dark of [false, true]) {
      const was = setDarkTheme(dark);
      const done = mountWithComponentStyles(FriendStatsComponent,
        '<table class="compare-table"><tr><td><span class="sub">(3)</span></td><td class="win"><span class="sub">(4)</span></td></tr></table>',
        'var(--mat-sys-surface-container-low)');
      try {
        document.querySelectorAll('.compare-table .sub').forEach(e => expect(textContrast(e)).withContext(`${dark} ${e.textContent}`).toBeGreaterThanOrEqual(4.5));
      } finally { done(); setDarkTheme(was); }
    }
  });

  for (const width of ['1000px', '390px']) {
    it(`d15: markierte und unmarkierte Zahlen enden an derselben Kante, einzeilig (${width})`, async () => {
      const { inFrame } = await import('../../testing/phone-frame');
      const { fixture, host } = await render('');
      const c = fixture.componentInstance;
      c.rows = [
        { label: 'a', mine: 1510, theirs: 1490, winner: 'mine' }, { label: 'b', mine: 7, theirs: 12, winner: 'theirs' },
        { label: 'c', mine: 66.7, theirs: 100, percent: true, winner: 'theirs' }];
      c.themeRows = [
        { theme: 'fork', mine: { acc: 100, attempts: 8 }, theirs: { acc: 71, attempts: 7 }, winner: 'mine' },
        { theme: 'pin', mine: { acc: 50, attempts: 12 }, theirs: { acc: 100, attempts: 18 }, winner: 'theirs' }];
      fixture.detectChanges();
      inFrame(host, parseInt(width, 10), root => {
        const doc = root.ownerDocument;
        const tables = Array.from(root.querySelectorAll<HTMLElement>('.compare-table')).filter(x => x.offsetWidth > 0);
        expect(tables.length).withContext('je Karte eine Tabelle sichtbar').toBe(2);
        for (const table of tables) {
          const cols = table.querySelector('tbody tr')!.children.length;
          for (let col = 2; col <= cols; col++) {
            const rects = Array.from(table.querySelectorAll(`tbody td:nth-child(${col})`)).map(td => {
              const nodes = doc.createTreeWalker(td, NodeFilter.SHOW_TEXT);
              const boxes: DOMRect[] = [];
              while (nodes.nextNode()) {
                const n = nodes.currentNode as Text, t = n.data;
                if (!t.trim()) continue;
                const r = doc.createRange();
                r.setStart(n, t.length - t.trimStart().length);
                r.setEnd(n, t.trimEnd().length);
                boxes.push(...Array.from(r.getClientRects()));
              }
              return boxes;
            });
            const rights = rects.map(b => Math.max(...b.map(r => r.right)));
            expect(Math.max(...rights) - Math.min(...rights)).withContext(`Spalte ${col}`).toBeLessThan(0.6);
            rects.forEach(b => expect(Math.max(...b.map(r => r.top)) - Math.min(...b.map(r => r.top))).withContext('einzeilig').toBeLessThan(8));
          }
        }
        const cards = root.querySelector('.fs-cards') as HTMLElement;
        expect(cards.scrollWidth).toBeLessThanOrEqual(cards.clientWidth);
      });
    });
  }

  it('d15: Handy mit UI-Größe 150 % und 200 % (260 und 195 px): Elo und Prozent bleiben einzeilig, nichts läuft über', async () => {
    const { inFrame } = await import('../../testing/phone-frame');
    const { fixture, host } = await render('');
    const { useRealTranslations } = await import('../../testing/real-translations');
    await useRealTranslations('de');   // „66,7 %“ mit geschütztem Leerzeichen, breiter als „66.7%“
    fixture.componentInstance.rows = [
      { label: 'stats.currentElo', mine: 1510, theirs: 1490, winner: 'mine' },
      { label: 'stats.accuracy', mine: 66.7, theirs: 71.4, percent: true, winner: 'theirs' }];
    fixture.detectChanges();
    for (const width of [195, 260]) {
      inFrame(host, width, root => {
        for (const td of Array.from(root.querySelectorAll('.compare-card tbody td:not(.metric)'))) {
          const range = root.ownerDocument.createRange();
          range.selectNodeContents(td);
          const lines = new Set(Array.from(range.getClientRects()).filter(r => r.width > 0).map(r => Math.round(r.top)));
          expect(lines.size).withContext(`${width}: ${td.textContent}`).toBe(1);
        }
        const cards = root.querySelector('.fs-cards')!;
        expect(cards.scrollWidth).toBeLessThanOrEqual(cards.clientWidth);
      });
    }
  });

  it('d15-Nachprüfung: am Handy (390 px) bleiben „Königsflügelangriff“ und die Zahlen neben dem Dreieck einzeilig', async () => {
    const { inFrame } = await import('../../testing/phone-frame');
    const { fixture, host } = await render('');
    const { useRealTranslations } = await import('../../testing/real-translations');
    await useRealTranslations('de');
    fixture.componentInstance.themeRows = [
      { theme: 'kingsideAttack', mine: { acc: 66.7, attempts: 12 }, theirs: { acc: 100, attempts: 18 }, winner: 'theirs' }] as never;
    fixture.detectChanges();
    inFrame(host, 390, root => {
      const cells = Array.from(root.querySelectorAll('.themes-phone tbody td'));
      expect(cells[0].textContent).toContain('Königsflügelangriff');
      for (const td of cells) {
        const range = root.ownerDocument.createRange();
        range.selectNodeContents(td);
        // Die kleine Anzahl in Klammern sitzt wenige Pixel tiefer; eine zweite Zeile läge mindestens 16 px darunter.
        const tops = Array.from(range.getClientRects()).filter(r => r.width > 0).map(r => r.top);
        expect(Math.max(...tops) - Math.min(...tops)).withContext(td.textContent ?? '').toBeLessThan(8);
      }
      const cards = root.querySelector('.fs-cards')!;
      expect(cards.scrollWidth).toBeLessThanOrEqual(cards.clientWidth);
    });
  });

  for (const lang of ['de', 'en', 'hr', 'hu']) {
    it(`d15: Themen ab 600 px mit Genauigkeit und Versuchen je Person, am Handy Klammer mit Erklärzeile (${lang})`, async () => {
      const { inFrame } = await import('../../testing/phone-frame');
      const { useRealTranslations } = await import('../../testing/real-translations');
      const { fixture, host } = await render('', 'claude-dev-user');
      const t = await useRealTranslations(lang);
      fixture.componentInstance.themeRows = [
        { theme: 'kingsideAttack', mine: { acc: 100, attempts: 1234 }, theirs: { acc: 71, attempts: 7 }, winner: 'mine' },
        { theme: 'pin', mine: null, theirs: { acc: 50, attempts: 2 }, winner: 'tie' }] as never;
      fixture.detectChanges();
      const shown = (root: HTMLElement, s: string) => root.querySelector<HTMLElement>(s)!.offsetHeight > 0;
      for (const width of [600, 820, 1366]) {
        inFrame(host, width, root => {
          expect([shown(root, '.themes-wide'), shown(root, '.themes-phone'), shown(root, '.bracket-note')]).withContext(`${width}`).toEqual([true, false, false]);
          const rows = Array.from(root.querySelectorAll<HTMLTableRowElement>('.themes-wide tr'));
          const [accuracy, attempts] = [t.instant('stats.accuracy'), t.instant('stats.attempts')];
          expect(Array.from(rows[0].cells).map(c => c.colSpan)).toEqual([1, 2, 2]);
          expect(Array.from(rows[1].cells).map(c => c.textContent!.trim())).toEqual([accuracy, attempts, accuracy, attempts]);
          expect(Array.from(rows[2].cells).slice(1).map(c => c.textContent!.replace(/\s/g, ''))).toEqual(['100%', '1234', '71%', '7']);
          expect(Array.from(rows[3].cells).slice(1, 3).map(c => c.textContent!.trim())).toEqual(['–', '–']);
          for (const cell of Array.from(root.querySelectorAll<HTMLElement>('.themes-wide thead th')))
            expect(cell.scrollWidth).withContext(`${width} ${cell.textContent}`).toBeLessThanOrEqual(cell.clientWidth);
          const textRight = (c: Element) => { const r = root.ownerDocument.createRange(); r.selectNodeContents(c); return r.getBoundingClientRect().right; };
          for (let i = 0; i < 4; i++)
            expect(Math.abs(textRight(rows[1].cells[i]) - textRight(rows[2].cells[i + 1]))).withContext(`${width}: Kopf ${i} bündig mit den Zahlen`).toBeLessThan(1);
          for (const cell of Array.from(rows[2].cells).slice(1)) {   // Themennamen dürfen umbrechen, Zahlen nicht
            const range = root.ownerDocument.createRange();
            range.selectNodeContents(cell);
            const lines = new Set(Array.from(range.getClientRects()).filter(r => r.width > 0).map(r => Math.round(r.top)));
            expect(lines.size).withContext(`${width} ${cell.textContent}`).toBe(1);
          }
          const cards = root.querySelector('.fs-cards')!;
          expect(cards.scrollWidth).toBeLessThanOrEqual(cards.clientWidth);
        });
      }
      inFrame(host, 390, root => {
        expect([shown(root, '.themes-wide'), shown(root, '.themes-phone'), shown(root, '.bracket-note')]).toEqual([false, true, true]);
        expect(root.querySelector('.bracket-note')!.textContent!.toLowerCase()).toContain(t.instant('stats.attempts').toLowerCase());
      });
    });
  }

  it('d12-rk-freundesvergleich-name-gekuerzt: voller Name im Kartenkopf, Freundesspalte am Laptop breiter als „Du“', async () => {
    const { host } = await render('1000px', 'claude-dev-user');
    const title = host.querySelector('.compare-card h2.vs-title') as HTMLElement;
    expect(title).not.toBeNull();
    const head = host.querySelector('.compare-card th.friend-col') as HTMLElement;
    const you = host.querySelector('.compare-card th.you-col') as HTMLElement;
    expect(head.getBoundingClientRect().width).toBeGreaterThan(you.getBoundingClientRect().width);
    expect(head.scrollWidth).withContext('„claude-dev-user“ passt ungekürzt').toBeLessThanOrEqual(head.clientWidth + 1);
  });

  it('b1-rk-freundesvergleich-kopf-naht: Spaltenkopf einzeilig mit Ellipse + Tooltip, Trennlinie je Zeile', async () => {
    const { host, FriendStatsComponent } = await render('480px', 'claude-dev-user-mit-langem-namen');
    const heads = Array.from(host.querySelectorAll('.compare-card thead th')) as HTMLElement[];
    const friendHead = host.querySelector('.compare-card th.friend-col') as HTMLElement;
    expect(friendHead).not.toBeNull();
    const st = getComputedStyle(friendHead);
    expect(st.whiteSpace).toBe('nowrap');
    expect(st.textOverflow).toBe('ellipsis');
    const tops = new Set(heads.slice(1).map(h => Math.round(h.getBoundingClientRect().height)));
    expect(tops.size).withContext('„Du“ und Freundesname gleich hoch').toBe(1);
    const css = (((FriendStatsComponent as unknown as { ɵcmp: { styles?: string[] } }).ɵcmp.styles) ?? [])
      .join('\n').replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.compare-table tr ?\{ ?border-bottom: 1px solid var\(--mat-sys-outline-variant\)/);
    expect(css).not.toMatch(/\.compare-table th, \.compare-table td ?\{[^}]*border-bottom/);
    const td = host.querySelector('.themes-card tbody td') as HTMLElement | null;
    expect(getComputedStyle(td!).borderBottomWidth).toBe('0px');
  });
});
