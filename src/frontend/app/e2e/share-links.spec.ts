import { test as base, expect, Page } from '@playwright/test';
import { API_BASE, Api, adminApi, newUserApi, upload } from './fixtures/api';
import { startFakeEngine } from './fixtures/fake-engine';
import {
  anonStatus, apiDelete, confirmDialog, copied, expectPieces, guestPage, ownerPage, playMove, recordApi, snackbarCopy, tokenOf,
} from './fixtures/share-links';

/**
 * Teilen-Links ohne Anmeldung: der Besitzer teilt über die Oberfläche, ein frischer Browser ohne Konto öffnet genau den
 * kopierten Link und benutzt ihn, der Besitzer nimmt ihn über die Oberfläche zurück, danach ist er tot (Seite UND API).
 * Je Test ein eigenes Konto mit eigenen Daten (fixtures/share-links.ts, Anlegen über die API).
 */
const test = base.extend<{ owner: Api }>({
  owner: async ({}, use) => { await use(await newUserApi()); },
});
test.setTimeout(150_000);

test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map(c => c.close())); });

const WHITE = 'Kranebitter, Ottilie';
const BLACK = 'Zwischenbrugger, Fridolin';
const GAME_HEAD = '[Event "Klubmeisterschaft"]\n[Site "Hintertux"]\n[Date "2026.10.10"]\n[White "' + WHITE + '"]\n[Black "' + BLACK + '"]\n'
  + '[Result "1-0"]\n[WhiteElo "1873"]\n[BlackElo "1791"]\n\n';
const GAME_PGN = GAME_HEAD + '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 1-0\n';
/** Kurz, weil jede Stellung vor der Zusammenfassung einzeln gerechnet wird. */
const SHORT_PGN = GAME_HEAD + '1. e4 e5 2. Nf3 Nc6 3. Bb5 1-0\n';

async function makeGame(api: Api, pgn = GAME_PGN): Promise<number> {
  await api.post('/api/games/import', { pgn });
  const list = await api.get('/api/games?take=20');
  return (Array.isArray(list) ? list : list.items)[0].id;
}

const line = (chapter: string, title: string, moves: string) =>
  '[Event "E2E"]\n[White "' + title + '"]\n[Black "' + chapter + '"]\n[Result "*"]\n\n' + moves + ' *\n';
const REPERTOIRE_PGN = [
  line('Italian', 'Giuoco Piano', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3'),
  line('Italian', 'Two Knights', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3'),
  line('Sicilian', 'Alapin', '1. e4 c5 2. c3'),
].join('\n');

async function makeRepertoire(api: Api): Promise<number> {
  const rep = await api.post('/api/repertoires', { name: 'White e4', description: '', isPublic: false, kind: 'Opening' });
  await api.post('/api/repertoires/' + rep.id + '/files', upload('file', REPERTOIRE_PGN, 'e2e.pgn'));
  return rep.id;
}

async function makeWorksheet(api: Api): Promise<number> {
  const ws = await api.post('/api/worksheets', { name: 'Tuesday group', perPage: 6 });
  await api.post('/api/worksheets/items', { worksheetId: ws.id, items: [
    { fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', heading: 'Back rank', solutionMoves: 'd1d8' },
    { fen: '4k3/8/8/3N3q/8/8/8/4K3 w - - 0 1', heading: 'Fork', solutionMoves: 'd5f6 e8e7 f6h5' },
  ] });
  await apiDelete(api, '/api/worksheets/' + ws.id + '/share');   // neue Blätter sind ab Werk geteilt; hier schaltet der Test selbst ein
  return ws.id;
}

async function makeReconstruction(api: Api): Promise<number> {
  const rc = await api.post('/api/reconstructions', { title: 'Remembered game', white: WHITE, black: BLACK });
  await api.post('/api/reconstructions/' + rc.id + '/parts', { kind: 0, moves: 'e4 e5 Nf3', continuesPrevious: true });
  await api.post('/api/reconstructions/' + rc.id + '/parts', { kind: 1, fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 30', continuesPrevious: false });
  return rc.id;
}

/** Kein Konto im Fenster und die Seite blieb beim Link (keine Umleitung zur Anmeldung). */
async function expectAnonymous(page: Page, link: string): Promise<void> {
  expect(await page.evaluate(() => localStorage.getItem('rookhub_user'))).toBeNull();
  expect(new URL(page.url()).pathname).toBe(new URL(link).pathname);
}

const INVALID = {
  game: 'This shared game does not exist or was removed.',
  line: 'This shared line does not exist, was removed or has expired.',
  worksheet: 'This link does not exist (any more).',
  reconstruction: 'This shared game does not exist (any more).',
};

test('Partie: teilen, ohne Anmeldung nachspielen, zurücknehmen', async ({ browser, owner }) => {
  const id = await makeGame(owner);
  const mine = await ownerPage(browser, owner);
  await mine.goto('/games/' + id);
  const link = await copied(mine, async () => {
    await mine.locator('button.game-menu').click();
    await mine.locator('button.share-item').click();
  });
  const token = tokenOf(link, /^\/g\/([^/]+)$/);
  expect((await owner.get('/api/games/' + id)).shareToken).toBe(token);

  const guest = await guestPage(browser);
  await guest.goto(link);
  await expect(guest.locator('.players')).toContainText(WHITE);
  await expect(guest.locator('.players')).toContainText(BLACK);
  await expect(guest.locator('app-move-list .move')).toHaveCount(16);
  await expectAnonymous(guest, link);

  // Blättern mit den Knöpfen und über die Zugliste.
  const board = guest.locator('.board-wrap app-chess-board');
  await expectPieces(board, { e2: 'white pawn', e4: null });
  await guest.locator('.nav-next').click();
  await expectPieces(board, { e2: null, e4: 'white pawn' });
  await expect(guest.locator('app-move-list .move.active')).toHaveText(/^e4/);
  await guest.locator('app-move-list .move[data-index="4"]').click();
  await expectPieces(board, { b5: 'white bishop', f1: null, c6: 'black knight' });
  await guest.locator('.nav-prev').click();
  await expectPieces(board, { b5: null, f1: 'white bishop' });

  // Der Besitzer hat Bearbeiten/Teilen/Löschen im Menü, der Gast nicht.
  const ownerOnly = ['.share-item', '.delete-item', 'a[href$="/edit"]'];
  await mine.locator('button.game-menu').click();
  for (const css of ownerOnly) await expect(mine.locator('.mat-mdc-menu-panel ' + css)).toHaveCount(1);
  await mine.keyboard.press('Escape');
  await guest.locator('button.game-menu').click();
  await expect(guest.getByRole('menuitem', { name: 'Copy PGN' })).toBeVisible();
  for (const css of [...ownerOnly, '.revoke-share']) await expect(guest.locator('.mat-mdc-menu-panel ' + css)).toHaveCount(0);
  await guest.keyboard.press('Escape');
  expect(await anonStatus('/api/games/' + id)).toBe(401);
  expect(await anonStatus('/api/games/' + id, 'DELETE')).toBe(401);
  const shared = await (await fetch(API_BASE + '/api/games/shared/' + token)).json();
  expect(shared.ownGameId ?? null, 'Partie-Id bleibt Fremden verborgen').toBeNull();

  // Zurücknehmen in der Partienliste.
  await mine.goto('/games');
  await mine.getByRole('button', { name: 'More actions' }).last().click();
  await mine.getByRole('menuitem', { name: 'Revoke share link' }).click();
  await confirmDialog(mine);
  await expect(mine.locator('mat-snack-bar-container')).toBeVisible();

  await guest.reload();
  await expect(guest.getByText(INVALID.game)).toBeVisible();
  await expect(guest.locator('app-chess-board')).toHaveCount(0);
  expect(await anonStatus('/api/games/shared/' + token)).toBe(404);

  // „Link kopieren“ gibt danach einen neuen, gültigen Link aus.
  const fresh = await copied(mine, async () => {
    await mine.getByRole('button', { name: 'More actions' }).last().click();
    await mine.getByRole('menuitem', { name: 'Copy share link' }).click();
  });
  expect(fresh).not.toBe(link);
  await guest.goto(fresh);
  await expect(guest.locator('.players')).toContainText(WHITE);
});

test('Repertoire-Linie: teilen, ohne Anmeldung blättern, im Profil widerrufen', async ({ browser, owner }) => {
  const id = await makeRepertoire(owner);
  const mine = await ownerPage(browser, owner);
  await mine.goto('/repertoires/' + id);
  const row = mine.locator('.line-item', { hasText: 'Giuoco Piano' });
  await row.locator('.line-menu-btn').click();
  await mine.getByRole('menuitem', { name: 'Share line' }).click();
  const dialog = mine.locator('app-share-line-dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Share this line');
  const link = await copied(mine, () => dialog.getByRole('button', { name: 'Copy' }).click());
  await expect(dialog.locator('.link-input')).toHaveValue(link);
  const token = tokenOf(link, /^\/l\/([^/]+)$/);

  const guest = await guestPage(browser);
  await guest.goto(link);
  await expect(guest.locator('.rep')).toHaveText('White e4');
  await expect(guest.locator('app-move-list .move')).toHaveText([/^e4/, /^e5/, /^Nf3/, /^Nc6/, /^Bc4/, /^Bc5/, /^c3/]);
  await expect(guest.locator('.line-picker'), 'nur diese eine Linie').toHaveCount(0);
  await expectAnonymous(guest, link);

  const board = guest.locator('.board-wrap app-chess-board');
  await expectPieces(board, { e2: 'white pawn' });
  await guest.getByRole('button', { name: 'Next move' }).click();
  await expectPieces(board, { e2: null, e4: 'white pawn', e7: 'black pawn' });
  await guest.keyboard.press('ArrowRight');
  await expectPieces(board, { e5: 'black pawn', e7: null });
  await guest.getByRole('button', { name: 'Last move' }).click();
  await expectPieces(board, { c3: 'white pawn', c4: 'white bishop', c5: 'black bishop' });
  await expect(guest.getByRole('button', { name: 'Next move' })).toBeDisabled();
  await guest.getByRole('button', { name: 'Previous move' }).click();
  await expectPieces(board, { c3: null, c2: 'white pawn' });

  // Nur ansehen: kein Teilen, keine Trainings- oder Bearbeiten-Wege, das Repertoire selbst bleibt zu.
  await expect(guest.locator('app-shared-line').locator('.line-menu-btn, .rep-share-btn, a[href*="/repertoires"], input, textarea')).toHaveCount(0);
  expect(await anonStatus('/api/repertoires/' + id)).toBe(401);

  await mine.goto('/profile');
  const card = mine.locator('app-shared-links-card');
  await expect(card.locator('.row')).toHaveCount(1);
  await expect(card.locator('a.open')).toHaveAttribute('href', '/l/' + token);
  await card.locator('button.revoke').click();
  await confirmDialog(mine);
  await expect(card.locator('.row')).toHaveCount(0);
  expect(await owner.get('/api/repertoires/shared-lines')).toEqual([]);

  await guest.reload();
  await expect(guest.getByText(INVALID.line)).toBeVisible();
  await expect(guest.locator('app-chess-board')).toHaveCount(0);
  expect(await anonStatus('/api/repertoires/shared-line/' + token)).toBe(404);
});

test('Ganzes Kapitel: ein Link mit allen Linien des Kapitels, ohne die der anderen', async ({ browser, owner }) => {
  const id = await makeRepertoire(owner);
  const mine = await ownerPage(browser, owner);
  await mine.goto('/repertoires/' + id);
  await mine.locator('.chapter-head', { hasText: 'Italian' }).getByRole('button', { name: 'Chapter actions' }).click();
  await mine.getByRole('menuitem', { name: 'Share chapter' }).click();
  const dialog = mine.locator('app-share-line-dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Share this chapter');
  await expect(dialog.locator('.line-name')).toHaveText('Italian');
  const link = await copied(mine, () => dialog.getByRole('button', { name: 'Copy' }).click());
  const token = tokenOf(link, /^\/l\/([^/]+)$/);

  const guest = await guestPage(browser);
  await guest.goto(link);
  await expect(guest.locator('.title')).toHaveText('Italian');
  await expect(guest.locator('.line-count')).toHaveText('Line 1 of 2');
  await expect(guest.locator('.line-select option')).toHaveCount(2);
  await expectAnonymous(guest, link);
  const board = guest.locator('.board-wrap app-chess-board');
  await guest.getByRole('button', { name: 'Last move' }).click();
  await expectPieces(board, { c5: 'black bishop', c3: 'white pawn', f6: null });

  await guest.getByRole('button', { name: 'Next line' }).click();
  await expect(guest.locator('.line-count')).toHaveText('Line 2 of 2');
  await expect(guest.getByRole('button', { name: 'Next line' })).toBeDisabled();
  await guest.getByRole('button', { name: 'Last move' }).click();
  await expectPieces(board, { f6: 'black knight', d3: 'white pawn', c5: null });

  await guest.getByRole('combobox', { name: 'Choose line' }).selectOption('0');
  await expect(guest.locator('.line-count')).toHaveText('Line 1 of 2');
  await expect(guest.locator('app-move-list .move').nth(5)).toHaveText(/^Bc5/);

  const dto = await (await fetch(API_BASE + '/api/repertoires/shared-line/' + token)).text();
  expect(dto, 'die Linie des anderen Kapitels ist nicht dabei').not.toMatch(/Alapin|Sicilian/);

  await mine.goto('/profile');
  await mine.locator('app-shared-links-card .row', { hasText: 'Italian' }).locator('button.revoke').click();
  await confirmDialog(mine);
  await expect(mine.locator('app-shared-links-card .row')).toHaveCount(0);
  await guest.reload();
  await expect(guest.getByText(INVALID.line)).toBeVisible();
});

test('Aufgabenblatt: teilen, ohne Anmeldung lösen, Teilen beenden', async ({ browser, owner }) => {
  const id = await makeWorksheet(owner);
  const mine = await ownerPage(browser, owner);
  await mine.goto('/worksheets/' + id);
  const toggle = mine.locator('.wd-share-toggle').getByRole('switch');
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  const link = await copied(mine, () => mine.locator('.wd-copy').click());
  const token = tokenOf(link, /^\/w\/([^/]+)$/);
  await mine.reload();
  await expect(toggle, 'gespeichert').toBeChecked();

  const guest = await guestPage(browser);
  await guest.goto(link);
  await expect(guest.locator('.wsv-sheet')).toHaveText('Tuesday group');
  await expect(guest.locator('.wsv-counter')).toHaveText('Task 1 of 2');
  await expect(guest.locator('.wsv-heading')).toHaveText('Back rank');
  await expectAnonymous(guest, link);
  const board = guest.locator('.wsv-board');
  await expectPieces(board, { d1: 'white rook', g8: 'black king' });

  // Aufgabe 1 auf Anhieb, Aufgabe 2 erst falsch, dann richtig (mit Gegnerantwort dazwischen).
  await playMove(board, 'd1', 'd8');
  await expect(guest.locator('.wsv-status')).toHaveText(/Correct!/);
  await guest.getByRole('button', { name: 'Next' }).click();
  await expect(guest.locator('.wsv-heading')).toHaveText('Fork');
  await playMove(board, 'd5', 'c7');
  await expect(guest.locator('.wsv-status')).toHaveText(/That is not the solution\./);
  await guest.getByRole('button', { name: 'Try again' }).click();
  await expectPieces(board, { d5: 'white knight', c7: null });
  await playMove(board, 'd5', 'f6');
  await expectPieces(board, { f6: 'white knight', e7: 'black king', e8: null });
  await playMove(board, 'f6', 'h5');
  await expect(guest.locator('.wsv-status')).toHaveText(/Correct!/);
  await guest.getByRole('button', { name: 'Done' }).click();
  await expect(guest.locator('.wsv-score')).toHaveText('1 of 2 solved first try');

  // Nichts zum Bearbeiten, und das Blatt des Besitzers bleibt zu.
  await expect(guest.locator('app-worksheet-solve').locator('input, textarea, .wd-share-toggle, a[href*="/worksheets"]')).toHaveCount(0);
  expect(await anonStatus('/api/worksheets/' + id)).toBe(401);

  await toggle.click();
  await confirmDialog(mine);
  await expect(toggle).not.toBeChecked();
  await expect(mine.locator('.wd-copy')).toHaveCount(0);
  expect((await owner.get('/api/worksheets/' + id)).shareToken ?? null).toBeNull();

  await guest.reload();
  await expect(guest.getByText(INVALID.worksheet)).toBeVisible();
  await expect(guest.locator('.wsv-board')).toHaveCount(0);
  expect(await anonStatus('/api/worksheets/shared/' + token)).toBe(404);
});

test('Rekonstruktion: teilen, ohne Anmeldung durchgehen, Teilen beenden', async ({ browser, owner }) => {
  const id = await makeReconstruction(owner);
  const mine = await ownerPage(browser, owner);
  await mine.goto('/reconstruct/' + id);
  await mine.locator('button.head-menu').click();
  await mine.getByRole('menuitem', { name: 'Share whole game' }).click();
  const link = await copied(mine, () => snackbarCopy(mine).click());
  const token = tokenOf(link, /^\/r\/([^/]+)$/);
  expect((await owner.get('/api/reconstructions/' + id)).shareToken).toBe(token);

  const guest = await guestPage(browser);
  await guest.goto(link);
  await expect(guest.getByRole('heading', { name: 'Remembered game' })).toBeVisible();
  await expect(guest.locator('.players')).toContainText(WHITE);
  await expect(guest.locator('.moves-section .move')).toHaveText([/e4/, /e5/, /Nf3/]);
  await expect(guest.locator('.gap-row'), 'die Lücke ist zu sehen').toHaveCount(1);
  await expectAnonymous(guest, link);

  const board = guest.locator('.board-wrap app-chess-board');
  await expect(guest.locator('.ply-count')).toHaveText('Move 1 of 4');
  await expectPieces(board, { e4: 'white pawn', e7: 'black pawn' });
  await guest.getByRole('button', { name: 'One move forward' }).click();
  await expect(guest.locator('.ply-count')).toHaveText('Move 2 of 4');
  await expectPieces(board, { e5: 'black pawn', e7: null });
  await guest.locator('.pos-row').click();
  await expect(guest.locator('.ply-count')).toHaveText('Move 4 of 4');
  await expectPieces(board, { d1: 'white rook', e4: null, g8: 'black king' });
  await guest.getByRole('button', { name: 'One move back' }).click();
  await expectPieces(board, { f3: 'white knight', d1: 'white queen' });

  await expect(guest.locator('app-shared-reconstruction')
    .locator('.head-menu, .part-menu, .certain-toggle, .add-row, input, textarea, a[href*="/reconstruct"]')).toHaveCount(0);
  expect(await anonStatus('/api/reconstructions/' + id)).toBe(401);

  await mine.locator('button.head-menu').click();
  await mine.locator('.stop-share-item').click();
  await confirmDialog(mine);
  await expect.poll(async () => (await owner.get('/api/reconstructions/' + id)).shareToken ?? null).toBeNull();

  await guest.reload();
  await expect(guest.getByText(INVALID.reconstruction)).toBeVisible();
  await expect(guest.locator('app-chess-board')).toHaveCount(0);
  expect(await anonStatus('/api/reconstructions/shared/' + token)).toBe(404);
});

/** Eigene Partie mit fertigem Text: Anforderung über die API, den Text liefert wie im Betrieb der Admin-Weg des Schreibers. */
async function gameWithSummary(owner: Api, markdown: string): Promise<{ id: number; stop: () => Promise<void> }> {
  test.setTimeout(300_000);   // die Analyse läuft im Takt des Hintergrunddienstes und teilt ihn mit anderen Aufträgen
  const id = await makeGame(owner, SHORT_PGN);
  const engine = await startFakeEngine(owner, API_BASE);
  try {
    await owner.post('/api/games/' + id + '/summary', { lang: 'en' });
    const writer = await adminApi();
    // Der Auftrag lässt sich erst übernehmen, wenn die Analyse fertig ist (vorher 409).
    await expect.poll(() => writer.post('/api/admin/own-game-summaries/' + id + '/start?lang=en').then(() => 'ok', e => String(e)),
      { message: 'Zusammenfassung übernehmen', timeout: 200_000, intervals: [1000] }).toBe('ok');
    await writer.put('/api/admin/own-game-summaries/' + id + '?lang=en', { markdown, model: 'e2e' });
  } catch (e) { await engine.stop(); throw e; }
  return { id, stop: engine.stop };
}

const HEADING = '# ' + WHITE + ' – ' + BLACK + ' (1-0)\n\n';
/** Alles, was die Beteiligten verriete — Teile der Namen, Wertungszahlen, Ort und Turnier. */
const secrets = (owner: Api) => new RegExp(['Kranebitter', 'Ottilie', 'Zwischenbrugger', 'Fridolin', '1873', '1791', 'Hintertux',
  'Klubmeisterschaft', owner.auth!.username].join('|'), 'i');

/** Weder eine API-Antwort noch die Seite noch die Link-Vorschau (Messenger-Abruf) nennt jemanden. */
async function expectNoNames(owner: Api, page: Page, link: string, token: string, bodies: { url: string; body: string }[]): Promise<void> {
  const names = secrets(owner);
  expect(bodies.some(b => b.url.includes('/api/games/anon/' + token)), 'die Partie kam über den anonymen Weg').toBe(true);
  for (const b of bodies) expect(b.body, b.url).not.toMatch(names);
  for (const path of ['', '/summary', '/evals']) {
    const res = await fetch(API_BASE + '/api/games/anon/' + token + path);
    expect(res.status, path).toBe(200);
    expect(await res.text(), 'anon' + path).not.toMatch(names);
  }
  expect(await page.content()).not.toMatch(names);
  expect(await page.title()).not.toMatch(names);
  const preview = await (await fetch(link, { headers: { 'user-agent': 'WhatsApp/2.23' } })).text();
  expect(preview, 'Link-Vorschau').toContain('og:title');
  expect(preview, 'Link-Vorschau').not.toMatch(names);
}

test('Anonymer Partie-Link: Text und Züge ohne Namen — auch in API-Antwort und Link-Vorschau', async ({ browser, owner }) => {
  const { id, stop } = await gameWithSummary(owner, HEADING + 'White builds a strong centre and wins after castling.\n');
  try {
    const mine = await ownerPage(browser, owner);
    await mine.goto('/games/' + id + '/summary');
    await expect(mine.locator('.players')).toContainText(WHITE);
    await mine.locator('button.summary-menu').click();
    await mine.locator('.share-anon-item').click();
    const link = await copied(mine, () => snackbarCopy(mine).click());
    const token = tokenOf(link, /^\/ga\/([^/]+)\/summary$/);
    expect(token).not.toBe((await owner.get('/api/games/' + id)).shareToken);

    const guest = await guestPage(browser);
    const api = recordApi(guest);
    await guest.goto(link);
    await expect(guest.getByText('White builds a strong centre and wins after castling.')).toBeVisible();
    await expect(guest.locator('.players')).toHaveText(/^White\s*–\s*Black\s*1-0$/);
    await expectAnonymous(guest, link);
    await expect(guest.locator('.summary-menu, .to-game, a.back')).toHaveCount(0);
    await expectNoNames(owner, guest, link, token, await api.bodies());

    // Die Züge dieser Partie stehen neben dem Text und lassen sich durchblättern.
    const side = guest.locator('app-summary-game-board');
    const board = side.locator('app-chess-board');
    await expect(side.locator('app-move-list .move')).toHaveText([/^e4/, /^e5/, /^Nf3/, /^Nc6/, /^Bb5/]);
    await expectPieces(board, { e2: 'white pawn', e4: null });
    await side.locator('.nav-forward').click();
    await expectPieces(board, { e2: null, e4: 'white pawn' });
    await side.locator('.nav-back').click();
    await expectPieces(board, { e2: 'white pawn', e4: null });
    await side.locator('app-move-list .move').last().click();
    await expectPieces(board, { b5: 'white bishop', f3: 'white knight', c6: 'black knight' });

    // Das anonyme Token öffnet den Weg mit Namen nicht.
    expect(await anonStatus('/api/games/shared/' + token)).toBe(404);
    await guest.goto('/g/' + token);
    await expect(guest.getByText(INVALID.game)).toBeVisible();

    await mine.locator('button.summary-menu').click();
    await mine.locator('.mat-mdc-menu-panel .revoke-share').click();
    await confirmDialog(mine);
    await expect.poll(() => anonStatus('/api/games/anon/' + token)).toBe(404);
    await guest.goto(link);
    await expect(guest.getByText(INVALID.game)).toBeVisible();
    await expect(guest.getByText('White builds a strong centre')).toHaveCount(0);
  } finally { await stop(); }
});

test('Anonymer Partie-Link: nennt der Fließtext einen Namen, bleibt der Text weg', async ({ browser, owner }) => {
  const { id, stop } = await gameWithSummary(owner, HEADING + 'Here Ottilie found a beautiful plan.\n');
  try {
    const mine = await ownerPage(browser, owner);
    await mine.goto('/games/' + id + '/summary');
    await mine.locator('button.summary-menu').click();
    await mine.locator('.share-anon-item').click();
    await expect(mine.locator('mat-snack-bar-container')).toContainText('mentions a name that cannot be removed safely');
    const link = await copied(mine, () => snackbarCopy(mine).click());
    const token = tokenOf(link, /^\/ga\/([^/]+)\/summary$/);

    const guest = await guestPage(browser);
    const api = recordApi(guest);
    await guest.goto(link);
    await expect(guest.locator('.players')).toHaveText(/^White\s*–\s*Black\s*1-0$/);
    await expect(guest.locator('.empty-state')).toBeVisible();
    await expectNoNames(owner, guest, link, token, await api.bodies());
  } finally { await stop(); }
});

/** Der Knopf auf der Ungültig-Seite selbst (nicht das Logo der Kopfleiste) führt auf die Startseite. */
async function expectWayHome(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Go to the start page' }).click();
  await expect(page).toHaveURL(u => u.pathname === '/');
}

const unknownToken = () => 'gibtesnicht' + Date.now().toString(36);

for (const [name, path, message, home] of [
  ['Partie', (t: string) => '/g/' + t, INVALID.game, true],
  ['anonymer Partie-Link', (t: string) => '/ga/' + t + '/summary', INVALID.game, true],
  ['Linie oder Kapitel', (t: string) => '/l/' + t, INVALID.line, true],
  ['Rekonstruktion', (t: string) => '/r/' + t, INVALID.reconstruction, true],
  ['Aufgabenblatt', (t: string) => '/w/' + t, INVALID.worksheet, false],   // Weg zur Startseite fehlt: eigenes test.fixme darunter
] as const) {
  test('Unbekannter Token, ' + name + ': verständliche Meldung statt leerer Seite', async ({ browser }) => {
    const guest = await guestPage(browser);
    await guest.goto(path(unknownToken()));
    await expect(guest.getByText(message)).toBeVisible();
    await expect(guest.locator('mat-spinner, app-chess-board, app-puzzle-board')).toHaveCount(0);
    if (home) await expectWayHome(guest);
  });
}

// PRODUKTFEHLER: worksheet-solve.component.html:4-8 zeigt bei ungültigem Link eine eigene mat-card nur mit Symbol und Satz statt
// app-share-unavailable — der Knopf „Go to the start page“ fehlt (DESIGN 5.10: ungültige Teilen-Links mit Weg zurück).
test.fixme('Unbekannter Token, Aufgabenblatt: Weg zur Startseite', async ({ browser }) => {
  const guest = await guestPage(browser);
  await guest.goto('/w/' + unknownToken());
  await expect(guest.getByText(INVALID.worksheet)).toBeVisible();
  await expectWayHome(guest);
});

/** Ein Serverfehler darf einen gültigen Link nicht für ungültig erklären; „Erneut versuchen“ öffnet ihn danach. */
async function expectRetryAfterServerError(page: Page, api: string, link: string, invalid: string, content: string): Promise<void> {
  await page.route('**' + api + '*', r => r.fulfill({ status: 500, body: '' }));
  await page.goto(link);
  const retry = page.getByRole('button', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await expect(page.getByText(invalid)).toHaveCount(0);
  await page.unroute('**' + api + '*');
  await retry.click();
  await expect(page.getByText(content).first()).toBeVisible();
}

test('Serverfehler beim Öffnen einer Rekonstruktion: „Retry“ statt „gibt es nicht“', async ({ browser, owner }) => {
  const { shareToken } = await owner.post('/api/reconstructions/' + await makeReconstruction(owner) + '/share');
  const guest = await guestPage(browser, { serviceWorkers: 'block' });
  await expectRetryAfterServerError(guest, '/api/reconstructions/shared/', '/r/' + shareToken, INVALID.reconstruction, 'Remembered game');
});

// PRODUKTFEHLER: worksheet-solve.component.ts (ngOnInit, error-Zweig) setzt bei JEDEM Fehler notFound — bei 500 oder Netzausfall
// heißt es „This link does not exist (any more).“ ohne „Retry“, obwohl der Link gilt (/g, /l und /r unterscheiden das über loadErrorKind).
test.fixme('Serverfehler beim Öffnen eines Aufgabenblatts: „Retry“ statt „gibt es nicht“', async ({ browser, owner }) => {
  const { shareToken } = await owner.post('/api/worksheets/' + await makeWorksheet(owner) + '/share');
  const guest = await guestPage(browser, { serviceWorkers: 'block' });
  await expectRetryAfterServerError(guest, '/api/worksheets/shared/', '/w/' + shareToken, INVALID.worksheet, 'Tuesday group');
});

// PRODUKTFEHLER: core/chunk-reload.ts (ChunkReloadService.handle → PAGE_RELOADER) lädt nach einem nicht ladbaren Bündel mit
// location.reload() neu. Beim ERSTEN Seitenaufbau hat der Router die Adresse da schon auf „/“ zurückgesetzt: wer einen Teilen-Link
// öffnet und dabei einen kurzen Netzaussetzer hat, landet auf der Startseite, der Link ist aus der Adresszeile verschwunden.
test.fixme('Netzaussetzer beim ersten Laden: nach dem Neuladen ist man wieder auf dem Teilen-Link', async ({ browser, owner }) => {
  const { shareToken } = await owner.post('/api/reconstructions/' + await makeReconstruction(owner) + '/share');
  const guest = await guestPage(browser, { serviceWorkers: 'block' });
  let failed = false;
  await guest.route('**/chunk-*.js', async r => {
    const response = await r.fetch();
    const body = await response.text();
    // Genau das Bündel der Teilen-Seite, einmal.
    if (!failed && body.includes('reconstruct.shared.notFound')) { failed = true; return r.abort(); }
    return r.fulfill({ response, body });
  });
  await guest.goto('/r/' + shareToken);
  await expect.poll(() => failed).toBe(true);
  await expect(guest.getByRole('heading', { name: 'Remembered game' })).toBeVisible({ timeout: 20_000 });
  expect(new URL(guest.url()).pathname).toBe('/r/' + shareToken);
});
