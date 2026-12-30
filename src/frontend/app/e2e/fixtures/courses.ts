import { expect, Locator, Page } from '@playwright/test';
import { Api, newUserApi, upload } from './api';
import { settledBoard, squareAt, Side } from './board-view';
import { expectState, seedSolveMode } from './solver';

/** Hilfen für courses.spec.ts: Kurse über die API anlegen, Züge am Brett klicken. */

export interface Line {
  chapter: string;
  title: string;
  fen: string;
  /** Zugtext ab der Stellung. Ein Kommentar hinter dem letzten Zug hält den Löser nach dem Lösen an (kein Auto-Weiter). */
  pgn: string;
  /** Die Züge von Weiß, von-nach. */
  solution: [string, string][];
}

/** Zwei Kapitel, drei Linien; Weiß löst alle. Nur nach der ersten geht es von selbst weiter. */
export const LINES: Line[] = [
  { chapter: 'Forks', title: 'Knight fork', fen: '4k3/8/8/3N3q/8/8/8/4K3 w - - 0 1', pgn: '1. Nf6+ Ke7 2. Nxh5', solution: [['d5', 'f6'], ['f6', 'h5']] },
  { chapter: 'Forks', title: 'Back rank', fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', pgn: '1. Rd8# {Mate on the back rank.}', solution: [['d1', 'd8']] },
  { chapter: 'Mates', title: 'Two rooks', fen: '7k/R7/1R6/8/8/8/8/K7 w - - 0 1', pgn: '1. Rb8# {The ladder.}', solution: [['b6', 'b8']] },
];

export interface Course { api: Api; bookId: number; name: string; puzzles: { id: number; title: string }[]; }

/** Frisches Konto mit eigenem Kurs. */
export async function newCourse(lines: Line[] = LINES): Promise<Course> {
  const api = await newUserApi();
  const name = 'E2E course ' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const chapters = [...new Set(lines.map(l => l.chapter))];
  const pgn = lines.map((l, i) => '[Event "E2E"]\n[Round "' + String(chapters.indexOf(l.chapter) + 1).padStart(3, '0') + '.' + String(i + 1).padStart(3, '0')
    + '"]\n[White "' + l.title + '"]\n[Black "' + l.chapter + '"]\n[Result "*"]\n[SetUp "1"]\n[FEN "' + l.fen + '"]\n\n' + l.pgn + ' *\n').join('\n');
  const form = upload('file', pgn, 'e2e.pgn');
  form.append('name', name);
  const { bookId } = await api.post('/api/courses', form);
  return { api, bookId, name, puzzles: await api.get('/api/courses/' + bookId + '/puzzles') };
}

/** Frisches Konto mit einem Kalkulationskurs (reine Stellungen, ein Kapitel). */
export async function newCalcCourse(fens: string[]): Promise<Omit<Course, 'puzzles'>> {
  const api = await newUserApi();
  const name = 'E2E calculation ' + Date.now().toString(36);
  const form = new FormData();
  form.append('name', name);
  const { bookId } = await api.post('/api/courses', form);
  await api.post('/api/courses/' + bookId + '/lines', { chapter: 'Week 1', text: fens.join('\n') });
  await api.put('/api/courses/' + bookId + '/calculation', { isCalculation: true });
  return { api, bookId, name };
}

/** Angemeldet, in der einfachen Spielweise (Figuren sichtbar, kein Auswahldialog). */
export async function signIn(page: Page, api: Api): Promise<void> {
  await seedSolveMode(page, 'easy');
  await page.addInitScript(auth => localStorage.setItem('rookhub_user', JSON.stringify(auth)), api.auth);
}

export const board = (page: Page): Locator => page.locator('.cg-wrap').first();
/** Titel der Linie, die der Löser gerade zeigt. */
export const lineTitle = (page: Page): Locator => page.locator('app-book-context-card .meta-title');

/** Zug per Klick auf Start- und Zielfeld. */
export async function playMove(page: Page, from: string, to: string, side: Side = 'white'): Promise<void> {
  const wrap = board(page);
  await settledBoard(wrap);
  const click = async (square: string) => {
    const box = (await wrap.locator('cg-board').boundingBox())!;
    const at = squareAt(square, side);
    await page.mouse.click(box.x + at.x * box.width, box.y + at.y * box.height);
  };
  await click(from);
  // Eingefrorenes Brett (Kalkulation, Training): eigener Auswahlring statt chessgrounds Feldmarkierung.
  await expect(page.locator('cg-board square.selected, .viz-select-overlay'), 'Figur auf ' + from + ' gewählt').toHaveCount(1);
  await click(to);
}

/** Löst die gezeigte Linie und wartet, bis der Server den Versuch gespeichert hat. */
export async function solveLine(page: Page, line: Line, saveUrl: RegExp = /\/api\/courses\/\d+\/results$/): Promise<void> {
  await expect(lineTitle(page)).toHaveText(line.title, { timeout: 20_000 });
  await expectState(page, 'AWAITING_USER_MOVE', 20_000);
  const saved = page.waitForResponse(r => saveUrl.test(r.url()) && r.request().method() === 'POST');
  for (const [i, [from, to]] of line.solution.entries()) {
    if (i) await expectState(page, 'AWAITING_USER_MOVE');
    await playMove(page, from, to);
  }
  const res = await saved;
  expect(res.ok()).toBe(true);
  expect(res.request().postDataJSON()).toMatchObject({ solved: true });
}
