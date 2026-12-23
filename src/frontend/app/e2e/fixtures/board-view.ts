import { expect, Locator, Page } from '@playwright/test';

export type Side = 'white' | 'black';

export interface BoardView {
  orientation: Side | null;
  /** Feld laut chessground → Mitte der Figur auf dem Schirm, relativ zum Brett (0..1). */
  pieces: Record<string, { x: number; y: number }>;
}

/** Liest Ausrichtung und die wirkliche Lage jeder Figur auf dem Schirm (nicht, was chessground sich gemerkt hat). */
export function readBoard(wrap: Locator): Promise<BoardView> {
  return wrap.evaluate(el => {
    const board = el.querySelector('cg-board')!.getBoundingClientRect();
    const pieces: Record<string, { x: number; y: number }> = {};
    for (const p of Array.from(el.querySelectorAll('cg-board piece:not(.ghost):not(.fading)'))) {
      const key = (p as HTMLElement & { cgKey?: string }).cgKey;
      if (!key || key === 'a0') continue;
      const r = p.getBoundingClientRect();
      pieces[key] = { x: (r.x + r.width / 2 - board.x) / board.width, y: (r.y + r.height / 2 - board.y) / board.height };
    }
    return {
      orientation: el.classList.contains('orientation-white') ? 'white' as const : el.classList.contains('orientation-black') ? 'black' as const : null,
      pieces,
    };
  });
}

/** Mitte eines Felds, relativ zum Brett (0..1). */
export function squareAt(square: string, side: Side): { x: number; y: number } {
  const x = (square.charCodeAt(0) - 97 + 0.5) / 8, y = (8 - Number(square[1]) + 0.5) / 8;
  return side === 'white' ? { x, y } : { x: 1 - x, y: 1 - y };
}

/** Wartet, bis das Brett so herum steht UND jede Figur auf dem Schirm dort liegt, wo ihr Feld bei dieser Ausrichtung ist. */
export async function expectOrientation(wrap: Locator, side: Side): Promise<void> {
  await expect(wrap).toHaveClass(new RegExp('\\borientation-' + side + '\\b'), { timeout: 15_000 });
  await expect.poll(async () => {
    const { pieces } = await readBoard(wrap);
    const entries = Object.entries(pieces);
    if (!entries.length) return ['keine Figuren'];
    return entries.filter(([sq, at]) => Math.hypot(at.x - squareAt(sq, side).x, at.y - squareAt(sq, side).y) > 0.03).map(([sq]) => sq);
  }, { message: 'Figuren liegen nicht auf ihren Feldern (Ausrichtung ' + side + ')', timeout: 10_000 }).toEqual([]);
}

/** Wartet, bis sich auf dem Brett nichts mehr bewegt (Aufgabenzug des Gegners, Animationen). */
export async function settledBoard(wrap: Locator): Promise<BoardView> {
  await expect(wrap.locator('cg-board piece').first()).toBeVisible({ timeout: 20_000 });
  let last = '';
  let same = 0;
  let view!: BoardView;
  await expect.poll(async () => {
    view = await readBoard(wrap);
    const now = JSON.stringify(view);
    same = now === last ? same + 1 : 0;
    last = now;
    return same;
  }, { message: 'Brett kommt nicht zur Ruhe', intervals: [300], timeout: 15_000 }).toBeGreaterThanOrEqual(4);
  return view;
}

/** Der eigentliche Test: drehen, wirklich gedreht, zurückdrehen, wie vorher. */
export async function expectFlipsAndBack(wrap: Locator, button: Locator, press = (b: Locator): Promise<void> => b.click()): Promise<void> {
  const before = await settledBoard(wrap);
  expect(before.orientation, 'Ausrichtung am Anfang').not.toBeNull();
  const start = before.orientation!;
  const turned: Side = start === 'white' ? 'black' : 'white';
  await expectOrientation(wrap, start);
  await expect(button).toBeVisible();

  await press(button);
  await expectOrientation(wrap, turned);
  const after = await readBoard(wrap);
  expect(Object.keys(after.pieces).sort(), 'dieselbe Stellung').toEqual(Object.keys(before.pieces).sort());
  for (const [sq, at] of Object.entries(before.pieces)) {
    expect(Math.hypot(at.x - after.pieces[sq].x, at.y - after.pieces[sq].y), 'Figur auf ' + sq + ' ist umgezogen').toBeGreaterThan(0.1);
  }

  await press(button);
  await expectOrientation(wrap, start);
}

/** Klick-Klick-Zug auf einem Brett, das so herum steht. */
export async function clickMove(page: Page, wrap: Locator, from: string, to: string, side: Side): Promise<void> {
  for (const sq of [from, to]) {
    const box = await wrap.locator('cg-board').boundingBox();
    if (!box) throw new Error('Brett nicht sichtbar');
    const at = squareAt(sq, side);
    await page.mouse.click(box.x + at.x * box.width, box.y + at.y * box.height);
    await page.waitForTimeout(150);
  }
}

/** Wartet, bis auf dem Feld eine Figur dieser Farbe steht. */
export async function expectPieceOn(wrap: Locator, square: string, color: Side): Promise<void> {
  await expect.poll(() => wrap.evaluate((el, sq) => Array.from(el.querySelectorAll('cg-board piece:not(.ghost):not(.fading)'))
    .filter(p => (p as HTMLElement & { cgKey?: string }).cgKey === sq).map(p => p.classList.contains('white') ? 'white' : 'black'), square),
  { message: 'Figur auf ' + square, timeout: 10_000 }).toEqual([color]);
}
