import { test, expect, Browser, BrowserContextOptions, Locator, Page } from '@playwright/test';
import { Api } from './fixtures/api';
import { BoardData, COURSE_LINES } from './fixtures/board-data';
import { clickMove, expectFlipsAndBack, expectOrientation, expectPieceOn, settledBoard, Side } from './fixtures/board-view';
import { expectState, seedSolveMode } from './fixtures/solver';

/**
 * „Brett drehen“ an jedem Brett (Nutzerwunsch 2026-12-23): je Brett-Seite ein Test — Knopf sichtbar, ein Klick dreht das
 * Brett wirklich (Klasse UND Lage jeder Figur auf dem Schirm), der zweite stellt den Anfang wieder her.
 *
 * Testdaten legt fixtures/board-data.ts über die echte API an; für die drei Seiten, die eine gerechnete Stellung brauchen,
 * meldet sich fixtures/fake-engine.ts als Engine-Provider an. Nicht hier: Bretter, die der isolierte Stack nicht hergibt
 * (E-Book-Leser, Partieformular, Vereinspartien, Turnierseite, LeagueHub, KidHub) — über ALLE Bretter wacht
 * src/app/board-flip-everywhere.spec.ts.
 */

interface BoardPage {
  name: string;
  /** Legt an, was die Seite braucht, und liefert ihre Adresse. */
  url: (d: BoardData) => Promise<string>;
  /** Wer die Seite öffnet; ohne Angabe ein normales Konto. */
  as?: 'user' | 'admin' | 'guest';
  /** Umschließendes Element des Bretts; ohne Angabe die Seite (ihr erstes Brett). */
  within?: string;
  /** Eigener Drehknopf der Seite statt des gemeinsamen (Material-Symbol). */
  ownIcon?: 'swap_vert' | 'cached' | 'flip_camera_android';
  /** Eigener Drehknopf ohne Material-Symbol (Selektor). */
  ownButton?: string;
  /** Klicks, bis das Brett da ist. */
  before?: (page: Page) => Promise<void>;
}

const PAGES: BoardPage[] = [
  { name: 'Zufallspuzzle', as: 'guest', url: async () => '/puzzles' },
  { name: 'einzelnes Puzzle', as: 'guest', url: async d => '/puzzles/' + (await d.puzzle()).id },
  { name: 'Endlos', url: async () => '/puzzles/endless', before: page => page.locator('.start-btn-top').click() },
  { name: 'Tagespuzzle', url: async d => { await d.course(); return '/puzzles/daily/' + new Date().toISOString().slice(0, 10).replace(/-/g, ''); } },
  { name: 'Buch-Puzzle', url: async d => '/puzzles/book/' + (await d.course()).puzzles[0].id },
  { name: 'Kurs lösen', url: async d => '/courses/' + (await d.course()).bookId + '/sequential' },
  { name: 'Kurs blättern', url: async d => '/courses/' + (await d.course()).bookId + '/browse' },
  { name: 'Kalkulation', url: async d => '/courses/' + await d.calcCourse() + '/calc', ownIcon: 'flip_camera_android' },
  { name: 'Repertoire-Detail', url: async d => '/repertoires/' + await d.repertoire() },
  { name: 'Repertoire-Baum', url: async d => '/repertoires/' + await d.repertoire() + '?mode=tree' },
  { name: 'Repertoire-Trainer', url: async d => '/repertoires/' + await d.repertoire() + '/train?mode=learn' },
  { name: 'geteilte Linie', as: 'guest', url: async d => '/l/' + await d.sharedLine(), ownIcon: 'swap_vert' },
  { name: 'Abweichungstrainer', as: 'admin', url: d => d.deviationUrl() },
  { name: 'Gesamtbaum aller Repertoires', url: async d => { await d.repertoire(); return '/repertoires/tree'; } },
  { name: 'Analysebrett', as: 'guest', url: async () => '/analysis' },
  { name: 'Partieansicht', url: async d => '/games/' + (await d.game()).id, ownIcon: 'swap_vert' },
  { name: 'geteilte Partie', as: 'guest', url: async d => '/g/' + (await d.game()).shareToken, ownIcon: 'swap_vert' },
  { name: 'Rekonstruktion', url: async d => '/reconstruct/' + (await d.reconstruction()).id },
  { name: 'geteilte Rekonstruktion', as: 'guest', url: async d => '/r/' + (await d.reconstruction()).shareToken, ownIcon: 'swap_vert' },
  { name: 'Aufgabenblatt lösen', as: 'guest', url: async d => '/w/' + (await d.worksheet()).shareToken },
  { name: 'Trainerstunde', as: 'admin', url: async d => '/training-videos/' + await d.lesson(), ownIcon: 'swap_vert' },
  { name: 'Trainerstunde nachspielen', as: 'admin', url: async d => '/training-videos/' + await d.lesson() + '/drill' },
  { name: 'Fragen aus den Trainerstunden', as: 'admin', url: async d => { await d.lesson(); return '/training-videos/questions'; } },
  { name: 'Punktepartie', url: async d => '/guess/' + await d.guessSession() },
  { name: 'Partie-Analyse', url: async d => '/analysis/games/' + await d.gameAnalysis(), ownIcon: 'swap_vert' },
  { name: 'Analyseraum', url: async () => '/analysis/room/new?title=E2E', before: createRoom, ownIcon: 'cached' },
  { name: 'Partie bearbeiten', url: async d => '/games/' + (await d.game()).id + '/edit', ownButton: 'button.flip' },
  { name: 'Stellungsaufbau', as: 'guest', url: async () => '/analysis', within: 'app-position-setup', ownIcon: 'cached',
    before: page => page.getByRole('button', { name: 'Set up position' }).click() },
  { name: 'Züge vergleichen', url: async d => '/analysis/compare/' + await d.comparison() },
];

const data = new BoardData();
test.afterAll(() => data.dispose());

/** Neue Seite als dieses Konto (null = Gast), Oberfläche englisch, Puzzles in der einfachen Spielweise. */
async function openAs(browser: Browser, api: Api | null, options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext({ locale: 'en-GB', ...options });
  const page = await context.newPage();
  await seedSolveMode(page, 'easy');
  if (api) await page.addInitScript(auth => localStorage.setItem('rookhub_user', JSON.stringify(auth)), api.auth);
  return page;
}

const account = (as: BoardPage['as']): Promise<Api | null> =>
  as === 'guest' ? Promise.resolve(null) : as === 'admin' ? data.admin() : data.user();

const board = (scope: Page | Locator): Locator => scope.locator('.cg-wrap').first();
const flipButton = (scope: Page | Locator): Locator => scope.getByTestId('board-flip').first();
const iconButton = (scope: Page | Locator, icon: string): Locator =>
  scope.locator('button:has(mat-icon:text-is("' + icon + '"))').first();

const knob = (scope: Page | Locator, p: BoardPage): Locator =>
  p.ownButton ? scope.locator(p.ownButton).first() : p.ownIcon ? iconButton(scope, p.ownIcon) : flipButton(scope);

async function openBoard(browser: Browser, p: BoardPage, options?: BrowserContextOptions): Promise<{ page: Page; scope: Page | Locator }> {
  const url = await p.url(data);
  const page = await openAs(browser, await account(p.as), options);
  await page.goto(url);
  await p.before?.(page);
  return { page, scope: p.within ? page.locator(p.within) : page };
}

/** Ein frischer Analyseraum: anlegen, Teilen-Dialog schließen; die Namensmaske braucht nur ein Gast. */
async function createRoom(page: Page): Promise<void> {
  await page.locator('.name-card .create-btn').click();
  await expect(page).toHaveURL(/\/analysis\/room\/[A-Za-z0-9]{10}/, { timeout: 15_000 });
  await page.locator('app-room-share-dialog').getByRole('button', { name: 'Close' }).click();
}

test.describe('Brett drehen: jede Brett-Seite', () => {
  for (const p of PAGES) {
    test(p.name, async ({ browser }) => {
      const { page, scope } = await openBoard(browser, p);
      try {
        await expectFlipsAndBack(board(scope), knob(scope, p));
      } finally { await page.context().close(); }
    });
  }
});

/** Die Stellung eines SVG-Diagramms (app-flashcard-board): Figur → Lage; ein chessground gibt es dort nicht. */
const diagram = (svg: Locator): Promise<string[]> => svg.locator('image').evaluateAll(els =>
  els.map(e => e.getAttribute('href')!.split('/').pop() + '@' + e.getAttribute('x') + ',' + e.getAttribute('y')).sort());

test('Aufgabenblatt: das Diagramm einer Aufgabe dreht sich und bleibt nach dem Neuladen gedreht', async ({ browser }) => {
  const page = await openAs(browser, await data.user());
  try {
    await page.goto('/worksheets/' + (await data.worksheet()).id);
    const svg = page.locator('app-flashcard-board svg').first();
    await expect(svg.locator('image').first()).toBeVisible({ timeout: 15_000 });
    const before = await diagram(svg);
    // Beide Spiegelungen: eine Figur auf (x, y) liegt danach auf (7-x, 7-y).
    const turned = before.map(p => p.replace(/@(\d),(\d)$/, (_, x, y) => '@' + (7 - +x) + ',' + (7 - +y))).sort();

    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/items/') && r.ok());
    await iconButton(page, 'swap_vert').click();
    await expect.poll(() => diagram(svg)).toEqual(turned);
    await saved;
    await page.reload();
    await expect(svg.locator('image').first()).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => diagram(svg)).toEqual(turned);

    const savedBack = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes('/items/') && r.ok());
    await iconButton(page, 'swap_vert').click();
    await expect.poll(() => diagram(svg)).toEqual(before);
    await savedBack; // das Blatt teilen sich mehrere Tests
  } finally { await page.context().close(); }
});

test.describe('Brett drehen: Handy (390 px, Touch)', () => {
  for (const name of ['einzelnes Puzzle', 'Kurs lösen', 'Analysebrett', 'geteilte Partie']) {
    test(name, async ({ browser }) => {
      const p = PAGES.find(x => x.name === name)!;
      const { page, scope } = await openBoard(browser, p, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      try {
        await expectFlipsAndBack(board(scope), knob(scope, p), b => b.tap());
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 'Seite scrollt nicht quer').toBeLessThanOrEqual(0);
      } finally { await page.context().close(); }
    });
  }
});

test('gedrehtes Puzzle: der Zug landet auf dem Feld, das man anklickt', async ({ browser }) => {
  const puzzle = await data.puzzle();
  const moves = puzzle.moves.split(' ');
  const solver: Side = puzzle.fen.split(' ')[1] === 'w' ? 'black' : 'white'; // moves[0] zieht der Gegner
  const turned: Side = solver === 'white' ? 'black' : 'white';
  const page = await openAs(browser, null);
  try {
    await page.goto('/puzzles/' + puzzle.id);
    await expectState(page, 'AWAITING_USER_MOVE', 20_000);
    const wrap = board(page);
    await settledBoard(wrap);
    await expectOrientation(wrap, solver);
    await flipButton(page).click();
    await expectOrientation(wrap, turned);

    await clickMove(page, wrap, moves[1].slice(0, 2), moves[1].slice(2, 4), turned);
    await expectPieceOn(wrap, moves[1].slice(2, 4), solver);
    await expectOrientation(wrap, turned); // der Zug dreht das Brett nicht zurück
    await expect(page.locator('.psc-card')).not.toHaveAttribute('data-state', 'FAILED');
  } finally { await page.context().close(); }
});

test('nächstes Puzzle: das Brett steht wieder richtig herum', async ({ browser }) => {
  const { bookId } = await data.course();
  const page = await openAs(browser, await data.user());
  try {
    await page.goto('/courses/' + bookId + '/sequential');
    await expectState(page, 'AWAITING_USER_MOVE', 20_000);
    const wrap = board(page);
    await settledBoard(wrap);
    await expectOrientation(wrap, 'white');
    await flipButton(page).click();
    await expectOrientation(wrap, 'black');

    // Linie 1 am gedrehten Brett lösen; beide Linien löst Weiß, ein Farbwechsel kann die Drehung also nicht aufheben.
    for (const [from, to] of COURSE_LINES[0].solution) {
      await settledBoard(wrap);
      await clickMove(page, wrap, from, to, 'black');
      await expectPieceOn(wrap, to, 'white');
    }
    await expect.poll(async () => {
      if (await page.locator('.cg-wrap piece.white.rook').count()) return true;
      const next = page.getByRole('button', { name: /^(skip_next )?Next puzzle/ }).first();
      if (await next.isVisible()) await next.click({ timeout: 2_000 }).catch(() => undefined); // läuft evtl. von selbst weiter
      return false;
    }, { message: 'Linie 2 erscheint', timeout: 20_000, intervals: [500] }).toBe(true);
    await settledBoard(wrap);
    await expectOrientation(wrap, 'white');
    await expectPieceOn(wrap, 'd1', 'white');
  } finally { await page.context().close(); }
});
