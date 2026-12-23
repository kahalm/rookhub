import { test as base, expect as baseExpect, Page } from '@playwright/test';
import { Api, newUserApi } from './fixtures/api';
import { expectOrientation } from './fixtures/board-view';
import {
  board, createRepertoire, expectPosition, hoursUntil, Line, lineStates, pgnOf, playLine, playMove, waitForIndex,
} from './fixtures/repertoire';

/**
 * Repertoire: anlegen und hochladen, lernen, abfragen (Termin und Stufe), Farbe Schwarz, Gesamtbaum über zwei
 * Repertoires samt „Ab hier trainieren“. Jeder Test hat ein eigenes Konto; geprüft wird, was der Nutzer sieht, und
 * danach der gespeicherte Stand (neu laden bzw. API).
 */
const test = base.extend<{ api: Api }>({
  api: async ({}, use) => { await use(await newUserApi()); },
  page: async ({ page, api }, use) => {
    await page.addInitScript(auth => localStorage.setItem('rookhub_user', JSON.stringify(auth)), api.auth);
    await use(page);
  },
});
test.use({ locale: 'en-GB', viewport: { width: 1280, height: 900 } });
/** Mehr Luft als die 5 s der Konfiguration: nach einem Seitenwechsel dauert das Nachladen unter Last länger. */
const expect = baseExpect.configure({ timeout: 15_000 });

const QGD: Line = { chapter: "Queen's Gambit", name: 'Declined', moves: 'd4 d5 c4 e6 Nc3' };
const QGD_LONG: Line = { chapter: "Queen's Gambit", name: 'Orthodox', moves: 'd4 d5 c4 e6 Nc3 Nf6 Bg5' };
const ITALIAN: Line = { chapter: 'Open Games', name: 'Italian', moves: 'e4 e5 Nf3 Nc6 Bc4' };

const lineRow = (page: Page, name: string) =>
  page.locator('.line-item').filter({ has: page.locator('.line-players', { hasText: new RegExp('^\\s*' + name + '\\s*$') }) });

/** Ansicht der Detailseite über ihr Symbol: die Umschalter haben derzeit keinen zugänglichen Namen. */
const viewMode = (page: Page, icon: string) => page.locator('mat-button-toggle:has(mat-icon:text-is("' + icon + '"))').getByRole('radio');

test('Repertoire anlegen und PGN hochladen: Kapitel und Linien erscheinen und bleiben', async ({ page, api }) => {
  await page.goto('/repertoires');
  await page.getByRole('button', { name: 'New repertoire' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Create' })).toBeDisabled();
  await dialog.getByLabel('Name', { exact: true }).fill('E2E White');
  await dialog.getByLabel('Category').click();
  await page.getByRole('option', { name: 'Opening' }).click();
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toBeHidden();

  // Die Karte steht zusätzlich unter „Last week“ — dort und im eigentlichen Bereich ist es dieselbe.
  const card = page.locator('mat-card.rep-card').filter({ hasText: 'E2E White' }).first();
  await expect(card.locator('.kind-chip')).toHaveText('Opening');
  await expect(card).toContainText('0 files');
  await card.getByRole('link', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/repertoires\/\d+$/);
  await expect(page.getByRole('heading', { name: 'E2E White' })).toBeVisible();
  await expect(page.getByText('No lines found in this repertoire.')).toBeVisible();

  await viewMode(page, 'edit').click();
  await page.locator('app-repertoire-edit input[type=file]').setInputFiles({
    name: 'white.pgn', mimeType: 'application/x-chess-pgn', buffer: Buffer.from(pgnOf([QGD, QGD_LONG, ITALIAN])),
  });
  await expect(page.getByText('1 file uploaded')).toBeVisible();
  await expect(page.locator('app-repertoire-edit mat-list-item')).toContainText('white.pgn');

  const expectLines = async () => {
    await expect(page.locator('.chapter-name')).toHaveText(["Queen's Gambit", 'Open Games']);
    await expect(page.locator('.chapter-count')).toHaveText(['2', '1']);
    await expect(page.locator('.chapter-color')).toHaveText([/White/, /White/]);
    await expect(page.locator('.line-item .line-players')).toHaveText(['Declined', 'Orthodox', 'Italian']);
  };
  await viewMode(page, 'list').click();
  await expectLines();

  const id = Number(new URL(page.url()).pathname.split('/').pop());
  const saved = await api.get('/api/repertoires/' + id);
  expect(saved.name).toBe('E2E White');
  expect(saved.files.map((f: { fileName: string }) => f.fileName)).toEqual(['white.pgn']);

  await page.reload();
  await expectLines();
  await lineRow(page, 'Italian').locator('.line-main').click();
  await expect(page.locator('app-move-list')).toContainText('Bc4');
  await page.getByRole('button', { name: 'All lines' }).click();
  await expectLines();
});

/**
 * Produktfehler: `[attr.aria-label]` am Host von mat-button-toggle (repertoire-detail.component.ts, Zeilen 122–132) kommt
 * nie beim Knopf an, die vier Symbole „Lines/Tree/Holes/Edit“ sind für Screenreader namenlos. Nötig wäre `[aria-label]`.
 */
test.fixme('Umschalter der Detailseite haben einen zugänglichen Namen', async ({ page, api }) => {
  const id = await createRepertoire(api, 'E2E Names', [QGD]);
  await page.goto('/repertoires/' + id);
  await expect(viewMode(page, 'edit')).toBeVisible();
  await expect(viewMode(page, 'edit')).toHaveAccessibleName('Edit');
});

/**
 * Produktfehler: RepertoireService.CreateAsync setzt ImportVersion nicht (bleibt 0, erst der Upload hebt sie). Ein eben
 * angelegtes leeres Repertoire gilt deshalb als veraltet, und die Liste bietet „1 repertoire can be updated“ an.
 */
test.fixme('Ein frisch angelegtes leeres Repertoire gilt nicht als veraltet', async ({ page, api }) => {
  await api.post('/api/repertoires', { name: 'E2E Empty', description: '', isPublic: false, kind: 'Opening' });
  const answered = page.waitForResponse(r => r.url().endsWith('/api/repertoires/reprocess/status'));
  await page.goto('/repertoires');
  await expect(page.locator('mat-card.rep-card').filter({ hasText: 'E2E Empty' }).first()).toBeVisible();
  expect(await (await answered).json()).toMatchObject({ total: 1, stale: 0 });
  await expect(page.locator('.reprocess-banner')).toHaveCount(0);
});

test('Neue Linie lernen: kommt in die Wiederholung, die erste Abfrage setzt den Termin', async ({ page, api }) => {
  const id = await createRepertoire(api, 'E2E Learn', [QGD]);
  await page.goto('/repertoires/' + id);
  await expect(lineRow(page, 'Declined').locator('.sr-add')).toBeVisible();   // noch nicht in der Wiederholung
  await page.locator('.course-bar').getByRole('link', { name: 'Learn' }).click();

  // Erster Durchgang: jeder eigene Zug wird vorgemacht, dann nachgespielt.
  await expect(page.locator('.feedback.learn')).toContainText('Memorise this move: d4');
  await playLine(board(page), QGD.moves, 'white');
  // Danach zwei Durchgänge ohne Vormachen.
  for (let pass = 2; pass <= 3; pass++) {
    await expect(page.locator('.line-done')).toContainText('play it through again');
    expect(await lineStates(api, id)).toEqual([]);   // erst nach dem letzten Durchgang gelernt
    await page.locator('.line-done').getByRole('button', { name: 'Again' }).click();
    await playLine(board(page), QGD.moves, 'white');
  }
  await page.locator('.line-done').getByRole('button', { name: 'Next line' }).click();
  await expect(page.getByText("All lines learned — they're now in your practice pool.")).toBeVisible();

  await expect.poll(async () => (await lineStates(api, id)).map(s => [s.inPool, s.level, s.reps])).toEqual([[true, 0, 0]]);
  expect(hoursUntil((await lineStates(api, id))[0].dueAt)).toBeLessThanOrEqual(0.02);   // sofort fällig

  await page.getByRole('button', { name: 'Start reviewing' }).click();
  await playLine(board(page), QGD.moves, 'white');
  await expect(page.locator('.repeat-due')).toContainText('Next review in 4 h');
  const [state] = await lineStates(api, id);
  expect(state).toMatchObject({ inPool: true, level: 1, reps: 1, lapses: 0 });
  expect(hoursUntil(state.dueAt)).toBeGreaterThan(3.9);
  expect(hoursUntil(state.dueAt)).toBeLessThanOrEqual(4.05);

  await page.goto('/repertoires/' + id);
  await expect(lineRow(page, 'Declined').locator('.sr-badge.scheduled')).toHaveText('S1');
});

/** Eine Linie auf diese Stufe bringen und sofort fällig machen (den Schlüssel kennt der Server aus „Alle aufnehmen“). */
async function dueAtLevel(page: Page, api: Api, id: number, level: number): Promise<void> {
  await page.goto('/repertoires/' + id);
  await page.locator('.line-item .sr-add').first().click();
  await expect(page.locator('.line-item .sr-badge.due')).toHaveText('S0');
  const [{ lineKey }] = await lineStates(api, id);
  for (let i = 0; i < level; i++) await api.post('/api/repertoires/' + id + '/training/line-review', { lineKey, label: '', correct: true });
  await api.post('/api/repertoires/' + id + '/training/make-due', { lineKeys: [lineKey] });
  await page.reload();
  await expect(page.locator('.line-item .sr-badge.due')).toHaveText('S' + level);
}

test('Fällige Linie richtig: eine Stufe höher, der Termin rückt weiter weg', async ({ page, api }) => {
  const id = await createRepertoire(api, 'E2E Correct', [QGD]);
  await dueAtLevel(page, api, id, 1);

  await page.locator('.course-bar').getByRole('link', { name: 'Review' }).click();
  await playLine(board(page), QGD.moves, 'white');
  await expect(page.locator('.repeat-due')).toContainText('Next review in 10 h');
  await expect(page.locator('.counts .ok')).toHaveText('✓ 3');
  await expect(page.locator('.counts .bad')).toHaveText('✗ 0');
  await page.locator('.line-done').getByRole('button', { name: 'Next line' }).click();
  await expect(page.getByText('Session complete! 3 of 3 correct.')).toBeVisible();

  const [state] = await lineStates(api, id);
  expect(state).toMatchObject({ level: 2, reps: 2, lapses: 0, inPool: true });
  expect(hoursUntil(state.dueAt)).toBeGreaterThan(9.9);
  expect(hoursUntil(state.dueAt)).toBeLessThanOrEqual(10.05);

  await page.goto('/repertoires/' + id + '/train');
  await expect(page.getByText('Nothing due right now. Next review in 10 h.')).toBeVisible();
});

test('Fällige Linie falsch: zurück auf Stufe 1 mit kurzem Termin', async ({ page, api }) => {
  const id = await createRepertoire(api, 'E2E Wrong', [QGD]);
  await dueAtLevel(page, api, id, 3);

  await page.locator('.course-bar').getByRole('link', { name: 'Review' }).click();
  await playMove(board(page), '', 'e4', 'white');
  const feedback = page.locator('.feedback.wrong');
  await expect(feedback).toContainText('Not in the repertoire — try again or reveal the solution.');
  // Der gespielte Zug bleibt stehen, bis der Nutzer ihn zurücknimmt oder die Lösung zeigt.
  await expect(feedback.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expectPosition(board(page), 'e4');
  await feedback.getByRole('button', { name: 'Try again' }).click();
  await expectPosition(board(page), '');
  await feedback.getByRole('button', { name: 'Show solution' }).click();
  await expect(feedback).toContainText('The move is d4.');
  await expectPosition(board(page), 'd4');
  await expect(page.locator('.counts .bad')).toHaveText('✗ 1');
  await feedback.getByRole('button', { name: 'Continue' }).click();
  await playLine(board(page), QGD.moves, 'white', 1);

  await expect(page.locator('.repeat-due')).toContainText('Next review in 4 h');
  const [state] = await lineStates(api, id);
  expect(state).toMatchObject({ level: 1, reps: 3, lapses: 1, inPool: true });
  expect(hoursUntil(state.dueAt)).toBeGreaterThan(3.9);
  expect(hoursUntil(state.dueAt)).toBeLessThanOrEqual(4.05);

  await page.goto('/repertoires/' + id);
  await expect(lineRow(page, 'Declined').locator('.sr-badge.scheduled')).toHaveText('S1');
});

test('Farbe Schwarz: Kapitel umstellen, das Brett steht schwarz unten und fragt die schwarzen Züge ab', async ({ page, api }) => {
  // Das erste Kapitel endet mit Schwarz und wird erkannt; das zweite endet mit Weiß und wird von Hand umgestellt.
  const sicilian: Line = { chapter: 'Sicilian', name: 'Najdorf move order', moves: 'e4 c5 Nf3 d6' };
  const french: Line = { chapter: 'French', name: 'Advance', moves: 'e4 e6 d4 d5 e5' };
  const id = await createRepertoire(api, 'E2E Black', [sicilian, french]);
  await page.goto('/repertoires/' + id);
  const chapter = (name: string) => page.locator('.chapter-block').filter({ has: page.locator('.chapter-name', { hasText: name }) });
  await expect(chapter('Sicilian').locator('.chapter-color')).toHaveText(/Black/);
  await expect(chapter('French').locator('.chapter-color')).toHaveText(/White/);

  await chapter('French').getByRole('button', { name: 'Chapter actions' }).click();
  await page.getByRole('menuitem', { name: 'Black' }).click();
  await expect(chapter('French').locator('.chapter-color')).toHaveText(/Black/);
  await expect.poll(async () => (await api.get('/api/repertoires/' + id + '/training/config')).chapterColors).toMatchObject({ French: 'b' });

  // Aus dem Konto, nicht aus dem Gerätespeicher.
  await page.evaluate(repId => localStorage.removeItem('rookhub_rep_train_chaptercolor_' + repId), id);
  await page.reload();
  await expect(chapter('French').locator('.chapter-color')).toHaveText(/Black/);

  await lineRow(page, 'Advance').locator('.sr-add').click();
  await expect(lineRow(page, 'Advance').locator('.sr-badge.due')).toBeVisible();
  await page.locator('.course-bar').getByRole('link', { name: 'Review' }).click();
  await expect(page.locator('.prompt')).toHaveText('Black to move — play your repertoire move.');
  await expectOrientation(board(page), 'black');
  await expectPosition(board(page), 'e4');   // Weiß zieht von selbst
  await playLine(board(page), french.moves, 'black');
  await expect(page.locator('.repeat-due')).toContainText('Next review in 4 h');
  await expect(page.locator('.counts .ok')).toHaveText('✓ 2');
  expect((await lineStates(api, id)).map(s => [s.level, s.lapses])).toEqual([[1, 0]]);
});

// --- Gesamtbaum --------------------------------------------------------------------------------------------------

/** Dieselbe Slawische Stellung über 1.c4: 1.d4 d5 2.c4 kommt hier nie vor, die Stellung nach 2…c6 schon. */
const SLAV: Line = { chapter: 'Slav', name: 'Slav via 1.c4', moves: 'c4 c6 d4 d5 Nf3' };
const treeMove = (page: Page, san: string) => page.locator('.child-item').filter({ has: page.locator('.child-san', { hasText: new RegExp('^\\s*' + san + '\\s*$') }) });
/** Die Herkunftszeile direkt unter dem Zug. */
const originOf = (page: Page, san: string) => treeMove(page, san).locator('xpath=following-sibling::*[1][contains(@class,"child-origin")]');

test('Gesamtbaum: Herkunft je Zug über eine Zugumstellung, abgewähltes Repertoire verschwindet', async ({ page, api }) => {
  await createRepertoire(api, 'E2E Gambit', [QGD, QGD_LONG]);
  const slav = await createRepertoire(api, 'E2E Slav', [SLAV]);
  await waitForIndex(api, 'd4 d5 c4', 'w');

  await page.goto('/repertoires');
  await page.getByRole('link', { name: 'Merged tree' }).click();
  await expect(treeMove(page, 'd4').locator('.child-count')).toHaveText('2 lines');
  await expect(originOf(page, 'd4')).toContainText('E2E Gambit');
  await expect(originOf(page, 'c4')).toContainText('E2E Slav');

  for (const san of ['d4', 'd5', 'c4']) await treeMove(page, san).click();
  await expectPosition(board(page), 'd4 d5 c4');
  await expect(page.locator('.child-item .child-san')).toHaveText(['e6', 'c6']);
  await expect(originOf(page, 'e6')).toHaveText(/^\s*E2E Gambit\s*$/);
  await expect(originOf(page, 'c6')).toContainText('Transposition');
  await expect(originOf(page, 'c6')).toContainText('continues in E2E Slav');
  await treeMove(page, 'c6').click();
  await expect(originOf(page, 'Nf3')).toHaveText(/^\s*E2E Slav\s*$/);
  await page.locator('.tree-actions').getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/moves=d4,d5,c4|moves=d4%2Cd5%2Cc4/);

  await page.getByRole('button', { name: 'Repertoires (2 of 2)' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'E2E Slav' }).uncheck();
  await dialog.getByRole('button', { name: 'Use 1 of 2' }).click();
  const expectDeselected = async () => {
    await expect(page.getByRole('button', { name: 'Repertoires (1 of 2)' })).toBeVisible();
    await expect(page.locator('.child-item .child-san')).toHaveText(['e6']);
  };
  await expectDeselected();
  await expect.poll(async () => JSON.stringify(await api.get('/api/view-state/repertoire.mergedTree'))).toContain(String(slav));
  await page.reload();
  await expectDeselected();
});

test('Ab hier trainieren, Stellungen üben: falscher Zug, Lösung, Zusammenfassung, nochmal üben', async ({ page, api }) => {
  const gambit = await createRepertoire(api, 'E2E Gambit', [QGD, QGD_LONG]);
  const slav = await createRepertoire(api, 'E2E Slav', [SLAV]);
  await waitForIndex(api, 'd4 d5 c4', 'w');
  await page.goto('/repertoires/tree?color=w&moves=d4,d5,c4');
  await page.getByRole('button', { name: 'Train from here' }).click();
  await page.getByRole('menuitem', { name: 'Practise positions' }).click();
  await expect(page.getByText('No learning progress is saved here.')).toBeVisible();

  const status = page.locator('.merged-train .status');
  // Der Gegner nimmt zuerst den Zug mit den meisten Linien (2…e6), am Ende des Wegs den übrigen (2…c6).
  await playMove(board(page), 'd4 d5 c4 e6', 'Nf3', 'white');
  await expect(status).toContainText('This move is not in your selection.');
  await expectPosition(board(page), 'd4 d5 c4 e6 Nf3');
  await page.getByRole('button', { name: 'Try again' }).click();
  await playMove(board(page), 'd4 d5 c4 e6', 'Nc3', 'white');
  await playMove(board(page), 'd4 d5 c4 e6 Nc3 Nf6', 'Bg5', 'white');
  await expect(status).toContainText('This path ends here.');
  await page.getByRole('button', { name: 'Continue' }).click();

  await expectPosition(board(page), 'd4 d5 c4 c6');
  await page.getByRole('button', { name: 'Show solution' }).click();
  await expect(status).toContainText('Correct: Nf3');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(status).toContainText('This path ends here.');
  await page.getByRole('button', { name: 'Continue' }).click();

  const summary = page.locator('section.summary');
  await expect(summary.locator('.questions')).toHaveText('Questions: 3');
  await expect(summary.locator('.mistake-count')).toHaveText('Mistakes: 2');
  await expect(summary.locator('.mistakes li > span')).toHaveText(['3. Nc3', '3. Nf3']);

  await summary.getByRole('button', { name: 'Practise these again' }).click();
  await playMove(board(page), 'd4 d5 c4 e6', 'Nc3', 'white');
  await playMove(board(page), 'd4 d5 c4 c6', 'Nf3', 'white');
  await expect(summary.locator('.questions')).toHaveText('Questions: 2');
  await expect(summary.locator('.mistake-count')).toHaveText('Mistakes: 0');
  await expect(summary.getByRole('button', { name: 'Practise these again' })).toHaveCount(0);

  // Die Seite verspricht, keinen Lernstand zu schreiben.
  expect(await lineStates(api, gambit)).toEqual([]);
  expect(await lineStates(api, slav)).toEqual([]);
  await summary.getByRole('link', { name: 'Back to the merged tree' }).click();
  await expectPosition(board(page), 'd4 d5 c4');
});

test('Ab hier trainieren, Linien wiederholen: Filterzeile, nur fällige, nächstes Repertoire, zurück zum Baum', async ({ page, api }) => {
  const gambit = await createRepertoire(api, 'E2E Gambit', [QGD_LONG, QGD, ITALIAN]);
  // Dieselbe Stellung nach 2…e6 über 1.c4.
  const english: Line = { chapter: 'English', name: 'English', moves: 'c4 e6 d4 d5 Nf3' };
  const other = await createRepertoire(api, 'E2E English', [english]);
  await waitForIndex(api, 'd4 d5 c4 e6', 'w');
  await page.goto('/repertoires/' + gambit);
  await lineRow(page, 'Orthodox').locator('.sr-add').click();
  await expect(lineRow(page, 'Orthodox').locator('.sr-badge.due')).toBeVisible();

  await page.goto('/repertoires/tree?color=w&moves=d4,d5,c4,e6');
  const repeat = async () => {
    await page.getByRole('button', { name: 'Train from here' }).click();
    await page.getByRole('menuitem', { name: 'Repeat lines' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'E2E English' })).toContainText('up to 1 line');
    await expect(dialog.getByRole('button', { name: 'E2E Gambit' })).toContainText('up to 2 lines');
    await dialog.getByRole('button', { name: 'E2E Gambit' }).click();
  };
  await repeat();

  // Die Italienische Linie erreicht die Stellung nicht; geübt wird auch, was nicht fällig ist.
  const filter = page.locator('.position-bar');
  await expect(filter).toContainText('Lines with this position · 2');
  await expect(page.locator('.counts')).toContainText('Line 1 of 2');
  const dueOnly = filter.getByRole('button', { name: 'Due only' });
  await dueOnly.click();
  await expect(dueOnly).toHaveAttribute('aria-pressed', 'true');
  await expect(filter).toContainText('Lines with this position · 1');

  await playLine(board(page), QGD_LONG.moves, 'white');
  await expect(page.locator('.repeat-due')).toContainText('Next review in 4 h');
  expect((await lineStates(api, gambit)).map(s => [s.level, s.lapses])).toEqual([[1, 0]]);
  await page.locator('.line-done').getByRole('button', { name: 'Next line' }).click();
  await page.getByRole('button', { name: 'Continue with “E2E English”' }).click();

  await expect(page).toHaveURL(new RegExp('/repertoires/' + other + '/train'));
  await expect(filter).toContainText('Lines with this position · 1');
  await expect(filter.getByRole('button', { name: 'Due only' })).toHaveCount(0);   // hier ist nichts fällig
  await playLine(board(page), english.moves, 'white');
  // Die Linie war nicht aufgenommen: die erste Bewertung nimmt sie auf und setzt sie auf Stufe 1.
  await expect(page.locator('.repeat-due')).toContainText('Next review in 4 h');
  const [reviewed, ...rest] = await lineStates(api, other);
  expect(rest).toEqual([]);
  expect(reviewed).toMatchObject({ level: 1, reps: 1, lapses: 0, inPool: true });
  expect(hoursUntil(reviewed.dueAt)).toBeGreaterThan(3.9);
  expect(hoursUntil(reviewed.dueAt)).toBeLessThanOrEqual(4.05);
  await page.locator('.line-done').getByRole('button', { name: 'Next line' }).click();
  await page.getByRole('link', { name: 'Back to the merged tree' }).click();
  await expectPosition(board(page), 'd4 d5 c4 e6');

  // ✕ hebt den Filter auf: der normale Trainer, in dem jetzt nichts fällig ist.
  await repeat();
  await filter.getByRole('button', { name: 'Remove position filter' }).click();
  await expect(filter).toBeHidden();
  await expect(page).not.toHaveURL(/position=/);
  await expect(page.getByText('Nothing due right now. Next review in 4 h.')).toBeVisible();
});
