import { test, expect, Page, Locator } from '@playwright/test';

/**
 * „Gemeinsam analysieren“ (Phase 1): zwei Browser — A legt auf dem Analysebrett einen Raum an, B tritt über den Link als
 * Gast bei, A zieht, B sieht den Zug (Server-Sent Events, kein Neuladen).
 */

/** Ein Feld des Bretts (weiß unten) anklicken. */
async function clickSquare(board: Locator, square: string): Promise<void> {
  const box = await board.boundingBox();
  if (!box) throw new Error('Brett nicht sichtbar');
  const file = square.charCodeAt(0) - 'a'.charCodeAt(0);
  const rank = Number(square[1]);
  const size = box.width / 8;
  await board.page().mouse.click(box.x + (file + 0.5) * size, box.y + (8 - rank + 0.5) * box.height / 8);
}

async function enterAsGuest(page: Page, name: string): Promise<void> {
  const field = page.getByLabel('Your name');
  await expect(field).toBeVisible({ timeout: 15_000 });
  await field.fill(name);
  await page.getByRole('button', { name: 'Join room' }).click();
  await expect(page.locator('.people')).toContainText(name, { timeout: 15_000 });
}

test('A legt einen Raum an, B tritt als Gast bei, A zieht, B sieht den Zug', async ({ browser }) => {
  const ctxA = await browser.newContext({ locale: 'en-GB' });
  const ctxB = await browser.newContext({ locale: 'en-GB' });
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  try {
    // A: Analysebrett → „Analyse together“ → Link mit Schlüssel → Raum öffnen
    await a.goto('/analysis');
    await a.getByRole('button', { name: 'Analyse together' }).click();
    const link = await a.locator('app-room-share-dialog input.link-input').inputValue({ timeout: 15_000 });
    expect(link).toMatch(/\/analysis\/room\/[A-Za-z0-9]{10}#key=[A-Za-z0-9]{24}$/);
    await a.getByRole('button', { name: 'Open room' }).click();
    await expect(a).toHaveURL(/\/analysis\/room\/[A-Za-z0-9]{10}$/);
    await enterAsGuest(a, 'Anna');

    // B: derselbe Link (mit Schlüssel = mitmachen), eigener Browser, ohne Konto
    await b.goto(link.replace(/^https?:\/\/[^/]+/, ''));
    await enterAsGuest(b, 'Ben');
    await expect(a.locator('.people')).toContainText('Ben', { timeout: 15_000 });

    // A zieht 1.e4 — B sieht den Zug im gemeinsamen Zugbaum
    const boardA = a.locator('app-analysis-board cg-board');
    await expect(boardA).toBeVisible();
    await clickSquare(boardA, 'e2');
    await clickSquare(boardA, 'e4');
    await expect(a.locator('app-analysis-move-tree')).toContainText('e4', { timeout: 10_000 });
    await expect(b.locator('app-analysis-move-tree')).toContainText('e4', { timeout: 10_000 });

    // B steht frei noch am Anfang; mit „Follow“ springt B's Brett auf A's Stellung (A leitet): 1.e4 ist dann der letzte Zug
    const prevB = b.getByRole('button', { name: 'Previous move' });
    await expect(prevB).toBeDisabled();
    await b.locator('mat-button-toggle').filter({ hasText: 'Follow' }).locator('button').click();
    await expect(prevB).toBeEnabled({ timeout: 10_000 });
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});
