import { test, expect, Page, Locator } from '@playwright/test';

/**
 * „Gemeinsam analysieren“: zwei Browser — A legt auf dem Analysebrett einen Raum an, B tritt über den Link als Gast bei,
 * A zieht, B sieht den Zug (Server-Sent Events, kein Neuladen). Phase 2 (1.084.0): B sieht A's Pfeil (in A's Farbe) und
 * Kommentar, A sieht die Marke von B im Zugbaum und springt per Klick dorthin. Phase 3 (1.085.0): A sperrt die Engine — B hat
 * keine Engine-Karte und kein „Bewertung zeigen“ mehr; A teilt die eigene Engine — B sieht „Engine von Anna“ mit Linien.
 * Einstieg ohne Analysebrett (`/analysis/room/new`, so kommen Live-Bretter und ClubHub herein): Raum + Teilen-Dialog. Der
 * Live-Einstieg selbst braucht eine laufende Lichess-Übertragung — die gibt es im isolierten Stack nicht (Specs + Unit-Tests).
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

/** Mit rechter Maustaste von `from` nach `to` ziehen (chessground: Pfeil zeichnen). */
async function drawArrow(board: Locator, from: string, to: string): Promise<void> {
  const box = await board.boundingBox();
  if (!box) throw new Error('Brett nicht sichtbar');
  const at = (sq: string) => ({
    x: box.x + (sq.charCodeAt(0) - 97 + 0.5) * box.width / 8,
    y: box.y + (8 - Number(sq[1]) + 0.5) * box.height / 8,
  });
  const page = board.page();
  await page.mouse.move(at(from).x, at(from).y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(at(to).x, at(to).y, { steps: 8 });
  await page.mouse.up({ button: 'right' });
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
    // 1.103.0: erst der Name des Raums (vorbelegt), dann „Open room“ → in den Raum, dort der Teilen-Dialog.
    await a.locator('app-room-create-dialog input').fill('E2E room');
    await a.locator('app-room-create-dialog .create-btn').click();
    await expect(a).toHaveURL(/\/analysis\/room\/[A-Za-z0-9]{10}$/, { timeout: 15_000 });
    const link = await a.locator('app-room-share-dialog input.link-input').inputValue({ timeout: 15_000 });
    expect(link).toMatch(/\/analysis\/room\/[A-Za-z0-9]{10}#key=[A-Za-z0-9]{24}$/);
    await expect(a.locator('app-room-share-dialog')).toContainText('E2E room');
    await a.locator('app-room-share-dialog').getByRole('button', { name: 'Close' }).click();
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

    // ── Phase 2 ──
    // A zeichnet nach 1.e4 einen Pfeil e7→e5: B steht (folgend) in derselben Stellung und sieht ihn in A's Farbe (die erste)
    await drawArrow(boardA, 'e7', 'e5');
    await expect(b.locator('app-analysis-board svg.cg-shapes line[stroke="#1565c0"]')).toHaveCount(1, { timeout: 10_000 });

    // A kommentiert die Stellung — B sieht den Kommentar im Zugbaum, mit Namen
    await a.getByPlaceholder('Comment on this position …').fill('Center first!');
    await a.getByRole('button', { name: 'Comment', exact: true }).click();
    await expect(b.locator('app-analysis-move-tree .row-cmt')).toContainText('Anna: Center first!', { timeout: 10_000 });

    // B geht frei zurück an den Anfang — A sieht B's Marke an der Ausgangsstellung und springt per Klick dorthin
    await b.locator('mat-button-toggle').filter({ hasText: 'Free' }).locator('button').click();
    await prevB.click();
    const markB = a.locator('app-analysis-move-tree .root-row button.mk', { hasText: 'B' });
    await expect(markB).toBeVisible({ timeout: 10_000 });
    await markB.click();
    await expect(a.getByRole('button', { name: 'Previous move' })).toBeDisabled({ timeout: 5_000 });

    // ── Phase 3 ──
    // A (Leiterin) stellt die Engine für die anderen aus: B hat weder Engine-Karte noch „Bewertung zeigen“, A behält ihre.
    await expect(b.locator('app-analysis-engine-card')).toBeVisible();
    await a.locator('app-room-engine-card mat-button-toggle').filter({ hasText: 'Off' }).locator('button').click();
    await expect(b.locator('app-room-engine-card .locked')).toBeVisible({ timeout: 10_000 });
    await expect(b.locator('app-analysis-engine-card')).toHaveCount(0);
    await expect(b.locator('app-eval-peek')).toHaveCount(0);
    await expect(a.locator('app-analysis-engine-card')).toBeVisible();

    // A geht zurück auf 1.e4 und teilt ihre Engine; B folgt A und sieht „Engine of Anna“ mit Linien zu derselben Stellung.
    await a.getByRole('button', { name: 'Next move' }).click();
    const engineA = a.locator('app-analysis-engine-card mat-slide-toggle button[role="switch"]');
    if ((await engineA.getAttribute('aria-checked')) !== 'true') await engineA.click();
    await a.getByRole('switch', { name: 'Show my engine' }).click();
    await b.locator('mat-button-toggle').filter({ hasText: 'Follow' }).locator('button').click();
    const shared = b.locator('app-room-engine-card');
    await expect(shared).toContainText('Engine of Anna', { timeout: 30_000 });
    await expect(shared.locator('.line-row').first()).toBeVisible();
    await expect(b.locator('app-analysis-engine-card')).toHaveCount(0);   // die Sperre gilt weiter für B's eigene Engine
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test('Raum ohne Analysebrett anlegen (/analysis/room/new, Einstieg aus Live-Brettern und ClubHub): Raum mit Teilen-Dialog', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'en-GB' });
  const page = await ctx.newPage();
  try {
    await page.goto('/analysis/room/new?title=Club%20evening');
    await expect(page.locator('.name-card input')).toHaveValue('Club evening', { timeout: 15_000 });
    await page.locator('.name-card .create-btn').click();
    await expect(page).toHaveURL(/\/analysis\/room\/[A-Za-z0-9]{10}$/, { timeout: 15_000 });
    const link = await page.locator('app-room-share-dialog input.link-input').inputValue({ timeout: 15_000 });
    expect(link).toMatch(/\/analysis\/room\/[A-Za-z0-9]{10}#key=[A-Za-z0-9]{24}$/);
    await expect(page.locator('app-room-share-dialog app-qr-code')).toBeVisible();
    // Zurück legt keinen zweiten Raum an: die Anlege-Adresse ist ersetzt.
    await page.getByRole('button', { name: 'Close' }).click();
    await expect(page.locator('app-analysis-board')).toBeVisible();
  } finally {
    await ctx.close();
  }
});
