import { Browser, BrowserContext, BrowserContextOptions, expect, Locator, Page, Response } from '@playwright/test';
import { API_BASE, Api } from './api';
import { squareAt, Side } from './board-view';

/** Hilfen für share-links.spec.ts: Besitzer (angemeldet, mit Zwischenablage) und Gast (frischer Browser ohne alles). */

const LOCALE = 'en-US';

/** Ein Fenster des Besitzers: angemeldet, darf die Zwischenablage lesen (dort landen die Teilen-Links). */
export async function ownerPage(browser: Browser, api: Api): Promise<Page> {
  const ctx = await browser.newContext({ locale: LOCALE, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.addInitScript(auth => localStorage.setItem('rookhub_user', JSON.stringify(auth)), api.auth);
  return ctx.newPage();
}

/** Ein Fenster ohne Anmeldung, ohne gemeinsamen Speicher mit dem Besitzer. */
export async function guestPage(browser: Browser, options: BrowserContextOptions = {}): Promise<Page> {
  const ctx: BrowserContext = await browser.newContext({ locale: LOCALE, ...options });
  return ctx.newPage();
}

/** Der Link muss auf das geprüfte Frontend zeigen und die erwartete Form haben; liefert das Token. */
export function tokenOf(link: string, shape: RegExp): string {
  const url = new URL(link);
  const m = shape.exec(url.pathname);
  expect(m, 'Form des Links ' + link).not.toBeNull();
  return m![1];
}

/** Führt die Kopier-Handlung aus und liefert, was danach in der Zwischenablage steht. */
export async function copied(page: Page, act: () => Promise<void>): Promise<string> {
  await page.evaluate(() => navigator.clipboard.writeText('leer'));
  await act();
  let text = '';
  await expect.poll(async () => (text = await page.evaluate(() => navigator.clipboard.readText())),
    { message: 'nichts in die Zwischenablage kopiert' }).not.toBe('leer');
  return text;
}

/** „Kopieren“ in der Meldung: so bietet die Oberfläche einen Link an, den der Server eben erst angelegt hat. */
export function snackbarCopy(page: Page): Locator {
  return page.locator('mat-snack-bar-container').getByRole('button', { name: 'Copy' });
}

export async function confirmDialog(page: Page): Promise<void> {
  const dialog = page.locator('app-confirm-dialog');
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

/** HTTP-Status eines Abrufs ohne Anmeldung. */
export async function anonStatus(path: string, method = 'GET'): Promise<number> {
  return (await fetch(API_BASE + path, { method })).status;
}

/** DELETE mit Anmeldung (der Client in api.ts kennt nur GET/POST/PUT). */
export async function apiDelete(api: Api, path: string): Promise<void> {
  const res = await fetch(API_BASE + path, { method: 'DELETE', headers: { Authorization: 'Bearer ' + api.auth!.token } });
  if (!res.ok) throw new Error('DELETE ' + path + ' → HTTP ' + res.status);
}

/** Figuren laut Brett, z. B. { e4: 'white pawn' }. */
function pieces(board: Locator): Promise<Record<string, string>> {
  return board.locator('cg-board').evaluate(el => {
    const out: Record<string, string> = {};
    for (const p of Array.from(el.querySelectorAll('piece:not(.ghost):not(.fading)'))) {
      const key = (p as HTMLElement & { cgKey?: string }).cgKey;
      const role = ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'].find(r => p.classList.contains(r));
      if (key) out[key] = (p.classList.contains('white') ? 'white ' : 'black ') + role;
    }
    return out;
  });
}

/** Wartet, bis auf den genannten Feldern genau das steht (null = leer). */
export async function expectPieces(board: Locator, want: Record<string, string | null>): Promise<void> {
  await expect.poll(async () => {
    const now = await pieces(board);
    return Object.fromEntries(Object.keys(want).map(sq => [sq, now[sq] ?? null]));
  }, { message: 'Stellung auf dem Brett', timeout: 10_000 }).toEqual(want);
}

/** Zug per Klick–Klick; wartet auf die Auswahl der Figur statt auf eine feste Zeit. */
export async function playMove(board: Locator, from: string, to: string, side: Side = 'white'): Promise<void> {
  const cg = board.locator('cg-board');
  const click = async (sq: string) => {
    const box = (await cg.boundingBox())!;
    const at = squareAt(sq, side);
    await cg.click({ position: { x: at.x * box.width, y: at.y * box.height }, force: true });
  };
  await click(from);
  await expect(cg.locator('square.selected')).toHaveCount(1);
  await click(to);
}

/** Schreibt alle Antworten der API mit, die das Fenster bekommt. */
export function recordApi(page: Page): { bodies: () => Promise<{ url: string; body: string }[]> } {
  const seen: Response[] = [];
  page.on('response', r => { if (new URL(r.url()).pathname.startsWith('/api/')) seen.push(r); });
  return { bodies: () => Promise.all(seen.map(async r => ({ url: r.url(), body: await r.text().catch(() => '') }))) };
}
