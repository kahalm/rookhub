import { Chess } from 'chess.js';
import { Browser, expect, Locator, Page } from '@playwright/test';
import { Api } from './api';
import { Side, squareAt } from './board-view';

/** Helfer für games.spec.ts: Partien über die API anlegen, Brett und Zugliste der Partieseiten lesen und bedienen. */

export interface SavedGame { id: number; white: string; black: string; result: string; moveCount: number }

/** Ein PGN aus Kopfdaten und Zügen; fehlende Kopfdaten bleiben weg. */
export function pgn(moves: string, headers: Record<string, string>): string {
  const h = { Result: '*', ...headers };
  return Object.entries(h).map(([k, v]) => '[' + k + ' "' + v + '"]').join('\n') + '\n\n' + moves + ' ' + h.Result + '\n';
}

/** Legt EINE Partie an und liefert ihre Id. */
export async function importGame(api: Api, text: string, ownerSide?: Side): Promise<number> {
  const r = await api.post<{ imported: number; ids: number[] }>('/api/games/import', { pgn: text, ownerSide });
  if (r.imported !== 1) throw new Error('Partie nicht angelegt: ' + JSON.stringify(r));
  return r.ids[0];
}

export const savedGames = (api: Api): Promise<SavedGame[]> => api.get<SavedGame[]>('/api/games?take=200');

/** Die gespeicherten Züge der Hauptvariante (SAN), aus dem PGN der API. */
export async function savedMoves(api: Api, id: number): Promise<string[]> {
  const chess = new Chess();
  chess.loadPgn((await api.get<{ pgn: string }>('/api/games/' + id)).pgn);
  return chess.history();
}

/** Seite als dieses Konto, Oberfläche englisch. */
export async function openAs(browser: Browser, api: Api): Promise<Page> {
  const context = await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.addInitScript(auth => localStorage.setItem('rookhub_user', JSON.stringify(auth)), api.auth);
  return page;
}

/** Die Stellung nach so vielen Halbzügen. */
export function fenAfter(sans: readonly string[], plies: number): string {
  const chess = new Chess();
  for (const san of sans.slice(0, plies)) chess.move(san);
  return chess.fen();
}

const ROLES: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

/** Wartet, bis auf dem Brett genau diese Stellung steht (jede Figur auf ihrem Feld, keine zu viel). */
export async function expectPosition(wrap: Locator, fen: string): Promise<void> {
  const want = new Chess(fen).board().flat().filter(p => !!p)
    .map(p => p!.square + ' ' + (p!.color === 'w' ? 'white' : 'black') + ' ' + ROLES[p!.type]).sort();
  await expect.poll(() => wrap.evaluate(el => Array.from(el.querySelectorAll('cg-board piece:not(.ghost):not(.fading)')).map(p => {
    const role = ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'].find(r => p.classList.contains(r));
    return (p as HTMLElement & { cgKey?: string }).cgKey + ' ' + (p.classList.contains('white') ? 'white' : 'black') + ' ' + role;
  }).sort()), { message: 'Stellung ' + fen }).toEqual(want);
}

/** Zieht per Klick auf Figur und Zielfeld; das Zielfeld erst, wenn das Brett die Figur als gewählt zeigt. */
export async function playMove(page: Page, wrap: Locator, from: string, to: string, side: Side = 'white'): Promise<void> {
  const click = async (sq: string): Promise<void> => {
    const box = await wrap.locator('cg-board').boundingBox();
    if (!box) throw new Error('Brett nicht sichtbar');
    const at = squareAt(sq, side);
    await page.mouse.click(box.x + at.x * box.width, box.y + at.y * box.height);
  };
  await wrap.scrollIntoViewIfNeeded();
  await click(from);
  await expect(wrap.locator('cg-board square.selected')).toHaveCount(1);
  await click(to);
}
