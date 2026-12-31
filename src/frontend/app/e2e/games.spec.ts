import { test, expect, Locator, Page } from '@playwright/test';
import { Chess } from 'chess.js';
import { API_BASE, Api, newUserApi } from './fixtures/api';
import { startFakeEngine } from './fixtures/fake-engine';
import { expectPosition, fenAfter, importGame, openAs, pgn, playMove, savedGames, savedMoves } from './fixtures/games';

/**
 * Gespeicherte Partien (/games): hochladen, Liste mit Laschen und Filtern, nachspielen, korrigieren, löschen, eigene Fehler
 * nachspielen, Stellung merken. Jeder Test hat sein eigenes Konto; Testdaten kommen über die API, die geprüfte Handlung
 * wird geklickt und danach am gespeicherten Stand (neu laden, API) nachgesehen.
 */

const ITALIAN = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6'];
const ITALIAN_TEXT = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6';
const ANNA = pgn(ITALIAN_TEXT, { Event: 'Stadtmeisterschaft', White: 'Adler, Anna', Black: 'Bauer, Bert', Date: '2026.03.01', Result: '1-0' });
const CARL = pgn('1. d4 d5 2. c4 e6 3. Nc3 Nf6', { Event: 'Landesliga', White: 'Cerny, Carl', Black: 'Dorn, Dora', Date: '2026.04.01', Result: '0-1' });
/** Der dritte Halbzug (2. Ke3) geht nicht. */
const BROKEN = pgn('1. e4 e5 2. Ke3 Nc6', { White: 'Kaputt, Karl', Black: 'Egal, Emil' });

const board = (page: Page): Locator => page.locator('.cg-wrap').first();
const rows = (page: Page): Locator => page.locator('.row.game');
const row = (page: Page, name: string): Locator => rows(page).filter({ hasText: name });
const confirmDialog = (page: Page): Locator => page.locator('app-confirm-dialog');
const activeMove = (page: Page): Locator => page.locator('app-move-list .move.active');

/** Zug in der Zugliste der Partieseite (Halbzug ab 0). */
const move = (page: Page, ply: number): Locator => page.locator('app-move-list .move[data-index="' + ply + '"]');

let api: Api;
let page: Page;

test.beforeEach(async ({ browser }) => {
  api = await newUserApi();
  page = await openAs(browser, api);
});
test.afterEach(async () => { await page.context().close(); });

test.describe('PGN hochladen', () => {
  const dialog = (): Locator => page.locator('app-pgn-import-dialog');

  async function paste(text: string): Promise<void> {
    await page.getByRole('button', { name: 'Upload PGN' }).click();
    await dialog().getByLabel('Paste PGN').fill(text);
    await dialog().getByRole('button', { name: 'Upload' }).click();
  }

  test('eine Partie einfügen: sie öffnet sich gleich und ist gespeichert', async () => {
    await page.goto('/games');
    await expect(page.locator('.empty-state')).toBeVisible();
    await page.getByRole('button', { name: 'Upload PGN' }).click();
    await expect(dialog().getByRole('button', { name: 'Upload' })).toBeDisabled();   // ohne Text geht nichts
    await dialog().getByLabel('Paste PGN').fill(ANNA);
    await dialog().getByRole('button', { name: 'Upload' }).click();

    await expect(page).toHaveURL(/\/games\/\d+$/);
    await expect(page.locator('.header .players')).toContainText('Adler, Anna');
    await expect(page.locator('.header .players')).toContainText('Bauer, Bert');
    await expect(page.locator('app-move-list .move')).toHaveCount(ITALIAN.length);

    const id = Number(page.url().split('/').pop());
    expect(await savedMoves(api, id)).toEqual(ITALIAN);
    await page.goto('/games');
    await expect(rows(page)).toHaveCount(1);
    await expect(row(page, 'Adler, Anna').locator('.score span')).toHaveText(['1', '0']);
    await expect(row(page, 'Adler, Anna').locator('.event')).toHaveText('Stadtmeisterschaft');
  });

  test('mehrere Partien aus einer Datei: Liste zeigt sie sofort, neueste zuerst', async () => {
    await page.goto('/games');
    await page.getByRole('button', { name: 'Upload PGN' }).click();
    await dialog().locator('input[type="file"]').setInputFiles({ name: 'zwei.pgn', mimeType: 'text/plain', buffer: Buffer.from(ANNA + '\n' + CARL) });
    await expect(dialog().locator('.file-name')).toHaveText('zwei.pgn');
    await dialog().getByRole('button', { name: 'Upload' }).click();

    await expect(page.getByText('2 new, 0 already there, 0 not imported')).toBeVisible();
    await expect(dialog()).toHaveCount(0);
    await expect(page).toHaveURL(/\/games$/);
    await expect(rows(page).locator('.p:first-child .name')).toHaveText(['Cerny, Carl', 'Adler, Anna']);
    await page.reload();
    await expect(rows(page)).toHaveCount(2);
    expect((await savedGames(api)).map(g => g.white)).toEqual(['Cerny, Carl', 'Adler, Anna']);
  });

  test('eine unspielbare Partie im Paket: der Dialog nennt sie, die anderen sind da', async () => {
    await page.goto('/games');
    await paste(ANNA + '\n' + BROKEN + '\n' + CARL);
    await expect(dialog().locator('.summary')).toHaveText('2 new, 0 already there, 1 not imported');
    await expect(dialog().locator('.failed li')).toHaveText(['#2 Kaputt, Karl – Egal, Emil: a move of the main line is not legal']);
    await dialog().getByRole('button', { name: 'Close' }).click();
    await expect(rows(page)).toHaveCount(2);
    expect((await savedGames(api)).map(g => g.white)).toEqual(['Cerny, Carl', 'Adler, Anna']);
  });

  test('dieselbe Partie noch einmal: als vorhanden erkannt, nichts doppelt', async () => {
    await importGame(api, ANNA);
    await page.goto('/games');
    await expect(rows(page)).toHaveCount(1);
    await paste(ANNA + '\n' + CARL);
    await expect(page.getByText('1 new, 1 already there, 0 not imported')).toBeVisible();
    // Genau eine NEUE Partie, aber zwei Ids: die Seite bleibt auf der Liste.
    await expect(rows(page)).toHaveCount(2);
    await expect(row(page, 'Adler, Anna')).toHaveCount(1);
    expect(await savedGames(api)).toHaveLength(2);
  });
});

test.describe('Partienliste', () => {
  /** Eine Online-Partie, zwei am Brett (eine davon die eigene, mit Liga), eine ohne Hinweis. */
  async function seed(): Promise<void> {
    await api.post('/api/extension/games', { source: 'lichess', externalId: 'e2e' + Date.now().toString(36), moves: ['e4', 'c5', 'Nf3'],
      white: 'onlinefritz', black: 'onlinefranz', result: '1-0', timeControl: '180+2' });
    const own = await importGame(api, ANNA, 'white');
    await api.put('/api/games/' + own, { moves: ITALIAN.map(san => ({ san })), white: 'Adler, Anna', black: 'Bauer, Bert', result: '1-0',
      event: 'Stadtmeisterschaft', date: '2026-03-01', ownerSide: 'white', classifier1: 'Stadtliga', classifier2: '2025/26', tags: ['Endspiel'] });
    await importGame(api, CARL);
    await importGame(api, pgn('1. c4 e5 2. g3', { White: 'Ohne, Otto', Black: 'Hinweis, Hans' }));
  }
  const tab = (kind: string): Locator => page.locator('.kind-tab[data-kind="' + kind + '"]');
  const names = (): Locator => rows(page).locator('.p:first-child .name');

  test('Laschen zeigen ihre Partien samt Zahl; die Wahl steht in der Adresse', async () => {
    await seed();
    await page.goto('/games');
    await expect(rows(page)).toHaveCount(4);
    await expect(tab('all')).toContainText('(4)');
    await expect(tab('online')).toContainText('(1)');
    await expect(tab('otb')).toContainText('(2)');

    await tab('online').click();
    await expect(names()).toHaveText(['onlinefritz']);
    await expect(page).toHaveURL(/kind=online/);
    await tab('otb').click();
    await expect(names()).toHaveText(['Cerny, Carl', 'Adler, Anna']);
    await page.reload();
    await expect(names()).toHaveText(['Cerny, Carl', 'Adler, Anna']);
    await page.goBack();
    await expect(names()).toHaveText(['onlinefritz']);
    await tab('all').click();
    await expect(rows(page)).toHaveCount(4);
  });

  test('Suche, Liga-Filter, Tag-Filter und „Nur meine Partien“', async () => {
    await seed();
    await page.goto('/games');
    await expect(rows(page)).toHaveCount(4);

    // Suche über das Turnier (steht nur im PGN-Kopf), dann ohne Treffer, dann zurück
    const search = page.getByLabel('Search games');
    await search.fill('Landesliga');
    await expect(names()).toHaveText(['Cerny, Carl']);
    await search.fill('gibtsnicht');
    await expect(page.locator('.no-hits')).toContainText('No game matches “gibtsnicht”.');
    await page.locator('.no-hits-clear').click();
    await expect(rows(page)).toHaveCount(4);

    const choose = async (select: string, option: string): Promise<void> => {
      await page.locator('mat-select.' + select).click();
      await page.getByRole('option', { name: option, exact: true }).click();
    };
    await choose('filter1', 'Stadtliga');
    await expect(names()).toHaveText(['Adler, Anna']);
    await choose('filter1', 'Lichess');   // abgeleitet aus der Quelle
    await expect(names()).toHaveText(['onlinefritz']);
    await choose('filter1', 'All');
    await choose('filter-tag', 'Endspiel');
    await expect(names()).toHaveText(['Adler, Anna']);
    await choose('filter-tag', 'All');
    await expect(rows(page)).toHaveCount(4);

    await page.getByRole('checkbox', { name: 'Only my games' }).check();
    await expect(names()).toHaveText(['Adler, Anna']);
    await expect(tab('all')).toContainText('(1)');
    await page.reload();
    await expect(page.getByRole('checkbox', { name: 'Only my games' })).toBeChecked();
    await expect(names()).toHaveText(['Adler, Anna']);
  });
});

test('Partie nachspielen: Knöpfe, Pfeiltasten und Zugliste führen dasselbe Brett', async () => {
  const id = await importGame(api, ANNA);
  await page.goto('/games');
  await row(page, 'Adler, Anna').locator('a.players').click();
  await expect(page).toHaveURL(new RegExp('/games/' + id + '$'));
  const at = async (plies: number): Promise<void> => {
    await expectPosition(board(page), fenAfter(ITALIAN, plies));
    if (plies === 0) await expect(activeMove(page)).toHaveCount(0);
    else await expect(activeMove(page)).toHaveAttribute('data-index', String(plies - 1));
  };
  const nav = (name: string): Locator => page.locator('.nav .nav-' + name);

  await at(0);
  await expect(nav('prev')).toBeDisabled();
  await nav('next').click();
  await at(1);
  await nav('next').click();
  await at(2);
  await nav('prev').click();
  await at(1);
  await nav('end').click();
  await at(8);
  await expect(nav('next')).toBeDisabled();
  await nav('start').click();
  await at(0);

  for (let ply = 1; ply <= 3; ply++) { await page.keyboard.press('ArrowRight'); await at(ply); }
  await page.keyboard.press('ArrowLeft');
  await at(2);

  await move(page, 5).click();   // 3… Bc5
  await at(6);
  await page.keyboard.press('ArrowRight');
  await at(7);
});

test.describe('Partie korrigieren', () => {
  const ply = (i: number): Locator => page.locator('.scan-moves .ply:not(.end)').nth(i);
  const plies = (): Locator => page.locator('.scan-moves .ply:not(.end)');
  const save = (): Locator => page.locator('.edit-page .header').getByRole('button', { name: 'Save' });
  let id: number;

  test.beforeEach(async () => { id = await importGame(api, ANNA); });

  test('Zug am Brett ersetzen und Ergebnis ändern: nach dem Speichern und Neuladen da', async () => {
    await page.goto('/games/' + id);
    await page.locator('.game-menu').click();
    await page.getByRole('menuitem', { name: 'Correct game' }).click();
    await expect(page).toHaveURL(new RegExp('/games/' + id + '/edit$'));

    await ply(6).click();   // 4. c3 → das Brett zeigt die Stellung DAVOR
    await expectPosition(board(page), fenAfter(ITALIAN, 6));
    await playMove(page, board(page), 'd2', 'd3');
    await expect(ply(6)).toHaveText('d3');
    await expect(ply(7)).toHaveText('Nf6');   // der Rest bleibt, er ist weiter legal
    await page.locator('mat-select[name="result"]').click();
    await page.getByRole('option', { name: '1/2-1/2', exact: true }).click();
    await save().click();

    await expect(page).toHaveURL(new RegExp('/games/' + id + '$'));
    const changed = ITALIAN.map((m, i) => i === 6 ? 'd3' : m);
    await expect(move(page, 6)).toHaveText('d3');
    await page.reload();
    await expect(move(page, 6)).toHaveText('d3');
    await expect(page.locator('.header .result')).toHaveText('½–½');
    await page.locator('.nav .nav-end').click();
    await page.locator('app-confirm-dialog button').last().click();   // Rückfrage vor dem Sprung (1.243.4)
    await expectPosition(board(page), fenAfter(changed, 8));
    expect(await savedMoves(api, id)).toEqual(changed);
  });

  test('wird der Rest unspielbar, fragt Speichern nach und lässt ihn nur nach dem Ja weg', async () => {
    await page.goto('/games/' + id + '/edit');
    await ply(1).click();   // 1… e5 → 1… c5: 3… Bc5 geht dann nicht mehr
    await playMove(page, board(page), 'c7', 'c5');
    await expect(page.locator('.scan-moves .ply.illegal')).toHaveCount(3);

    await save().click();
    await expect(confirmDialog(page)).toContainText('3 moves are not legal and will be dropped. Save anyway?');
    await confirmDialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmDialog(page)).toHaveCount(0);
    await expect(plies()).toHaveCount(8);
    expect(await savedMoves(api, id)).toEqual(ITALIAN);

    await save().click();
    await confirmDialog(page).getByRole('button', { name: 'OK' }).click();
    await expect(page).toHaveURL(new RegExp('/games/' + id + '$'));
    await page.reload();
    await expect(page.locator('app-move-list .move')).toHaveCount(5);
    expect(await savedMoves(api, id)).toEqual(['e4', 'c5', 'Nf3', 'Nc6', 'Bc4']);
  });

  test('Verlassen mit ungespeicherten Änderungen fragt nach (Zurück-Pfeil und Browser-Zurück)', async () => {
    await page.goto('/games/' + id);
    await page.locator('.game-menu').click();
    await page.getByRole('menuitem', { name: 'Correct game' }).click();

    // Ohne Änderung geht es ohne Frage zurück.
    await page.locator('.edit-page .header').getByRole('link', { name: 'Back' }).click();
    await expect(page).toHaveURL(new RegExp('/games/' + id + '$'));
    await page.locator('.game-menu').click();
    await page.getByRole('menuitem', { name: 'Correct game' }).click();

    await page.getByLabel('Event', { exact: true }).fill('Nicht gespeichert');
    await page.locator('.edit-page .header').getByRole('link', { name: 'Back' }).click();
    await expect(confirmDialog(page)).toContainText('You have unsaved corrections. Leave the page and discard them?');
    await confirmDialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmDialog(page)).toHaveCount(0);   // sonst träfe die nächste Prüfung noch diesen Dialog
    await expect(page).toHaveURL(/\/edit$/);
    await expect(page.getByLabel('Event', { exact: true })).toHaveValue('Nicht gespeichert');

    await page.goBack();
    await expect(confirmDialog(page)).toBeVisible();
    await confirmDialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmDialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/edit$/);
    await expect(page.getByLabel('Event', { exact: true })).toHaveValue('Nicht gespeichert');

    await page.locator('.edit-page .header').getByRole('link', { name: 'Back' }).click();
    await confirmDialog(page).getByRole('button', { name: 'OK' }).click();
    await expect(page).toHaveURL(new RegExp('/games/' + id + '$'));
    const { pgn: stored } = await api.get('/api/games/' + id);
    expect(stored).toContain('[Event "Stadtmeisterschaft"]');
  });
});

test.describe('Partie löschen', () => {
  test('aus der Liste: Abbrechen lässt sie stehen, OK entfernt sie für immer', async () => {
    const id = await importGame(api, ANNA);
    const other = await importGame(api, CARL);
    await page.goto('/games');
    const askDelete = async (): Promise<void> => {
      await row(page, 'Adler, Anna').getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Delete' }).click();
      await expect(confirmDialog(page)).toContainText('Delete this saved game?');
    };
    await askDelete();
    await confirmDialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmDialog(page)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(2);
    expect((await savedGames(api)).map(g => g.id)).toContain(id);

    await askDelete();
    await confirmDialog(page).getByRole('button', { name: /^(OK|Delete)$/ }).click();
    await expect(row(page, 'Adler, Anna')).toHaveCount(0);
    await expect(page.locator('.kind-tab[data-kind="all"]')).toContainText('(1)');
    await page.reload();
    await expect(rows(page)).toHaveCount(1);
    expect((await savedGames(api)).map(g => g.id)).toEqual([other]);
  });

  test('von der Partieseite: danach steht man in der Liste, die Partie gibt es nicht mehr', async () => {
    const id = await importGame(api, ANNA);
    await page.goto('/games/' + id);
    await page.locator('.game-menu').click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await confirmDialog(page).getByRole('button', { name: /^(OK|Delete)$/ }).click();
    await expect(page).toHaveURL(/\/games$/);
    await expect(page.locator('.empty-state')).toBeVisible();
    await page.goto('/games/' + id);
    await expect(page.locator('.empty-state')).toContainText('This game doesn\'t exist or was removed.');
    expect(await savedGames(api)).toEqual([]);
  });
});

test('eigene Fehler nachspielen: analysieren, danebengreifen, finden, Lösung zeigen, Stand gespeichert', async () => {
  test.setTimeout(150_000);   // allein die Analyse darf bis zu 60 s dauern
  // Die Attrappe gibt der Seite am Zug immer +0,30 und nennt den ersten legalen Zug als besten: jeder Partiezug kostet
  // dieselben gut 5 Prozentpunkte (Ungenauigkeit), also ist jeder der drei weißen Züge eine Aufgabe.
  const moves = ITALIAN.slice(0, 6);
  const best = (task: number): { from: string; to: string; san: string } =>
    new Chess(fenAfter(moves, 2 * task)).moves({ verbose: true })[0];
  const id = await importGame(api, pgn('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5', { White: 'Adler, Anna', Black: 'Bauer, Bert' }), 'white');
  const engine = await startFakeEngine(api, API_BASE);
  try {
    await page.goto('/games/' + id);
    await page.getByRole('button', { name: 'Analyse game' }).click();
    await page.locator('app-analyze-choice-dialog').getByRole('button', { name: 'With engine' }).click();
    const start = page.getByRole('button', { name: 'Replay your mistakes (3)' });
    await expect(start).toBeVisible({ timeout: 60_000 });
    await start.click();

    const trainer = page.locator('app-mistakes-trainer');
    const prompt = trainer.locator('.prompt');
    const button = (name: string | RegExp): Locator => trainer.getByRole('button', { name });

    // Aufgabe 1: erst daneben (nicht unter den Kandidaten), nochmal, dann gefunden — zählt nicht als selbst gefunden.
    await expect(trainer.locator('.progress')).toHaveText('Mistake 1 of 3');
    await expect(prompt).toHaveText('e4 was played. Find a better move.');
    await expectPosition(board(page), fenAfter(moves, 0));
    await playMove(page, board(page), 'g2', 'g4');
    await expect(prompt).toHaveText('g4 is not it.');
    await button('Try again').click();
    await expectPosition(board(page), fenAfter(moves, 0));
    await playMove(page, board(page), best(0).from, best(0).to);
    await expect(prompt).toHaveText('Correct, ' + best(0).san + ' was the move.');
    await button('Next').click();

    // Aufgabe 2: auf Anhieb.
    await expect(prompt).toHaveText('Nf3 was played. Find a better move.');
    await expectPosition(board(page), fenAfter(moves, 2));
    await playMove(page, board(page), best(1).from, best(1).to);
    await expect(prompt).toHaveText('Correct, ' + best(1).san + ' was the move.');
    await button('Next').click();

    // Aufgabe 3: Lösung zeigen.
    await expect(prompt).toHaveText('Bc4 was played. Find a better move.');
    await button('Show solution').click();
    await expect(prompt).toHaveText(best(2).san + ' was better.');
    await expectPosition(board(page), fenAfter([...moves.slice(0, 4), best(2).san], 5));
    await button('Finish').click();
    await expect(trainer.locator('.summary')).toHaveText('You found 1 of 3 yourself.');
    await trainer.locator('.actions').getByRole('button', { name: 'Close' }).click();
    await expect(trainer).toHaveCount(0);
    await expect(page.locator('app-move-list')).toBeVisible();

    await expect.poll(async () => {
      // 404, solange noch nichts gespeichert ist: weiter warten statt abbrechen.
      const m = await api.get('/api/games/' + id + '/mistakes').catch((e: Error) => {
        if (e.message.includes('HTTP 404')) return null;
        throw e;
      });
      if (!m) return null;
      return { total: m.total, solved: m.solved, open: m.open, plies: m.solvedPlies };
    }).toEqual({ total: 3, solved: 1, open: 2, plies: [2] });

    await page.goto('/games');
    await expect(row(page, 'Adler, Anna').locator('.mistakes')).toContainText('Mistakes replayed');
    await expect(page.getByRole('checkbox', { name: 'Only games with open mistakes (1)' })).toBeVisible();
  } finally { await engine.stop(); }
});

test('Stellung merken: mit Schlagwort und Kommentar, bleibt an genau dieser Stellung, lässt sich zurücknehmen', async () => {
  const id = await importGame(api, ANNA);
  await page.goto('/games/' + id);
  const mark = page.locator('.nav-mark button');
  const dialog = page.locator('app-mark-notes-dialog');
  await move(page, 4).click();   // 3. Bc4
  await expect(mark).toHaveAttribute('aria-pressed', 'false');
  await mark.click();
  await dialog.getByRole('button', { name: 'Tactics', exact: true }).click();
  await dialog.getByLabel('Comment', { exact: true }).fill('Der Punkt f7');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(mark).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(mark).toHaveAttribute('aria-pressed', 'false');

  const key = fenAfter(ITALIAN, 5).split(' ').slice(0, 3).join(' ');
  const [stored, ...more] = await api.get<any[]>('/api/positions/marked');
  expect(more).toEqual([]);
  expect(stored).toMatchObject({ savedGameId: id, ply: 5, tags: ['tactic'], comment: 'Der Punkt f7' });
  expect(stored.fen.startsWith(key)).toBe(true);

  await page.reload();
  await move(page, 4).click();
  await expect(mark).toHaveAttribute('aria-pressed', 'true');
  await mark.click();
  await expect(dialog).toContainText('Der Punkt f7');
  await expect(dialog.locator('.mn-chip.on')).toHaveText(['Tactics']);
  await dialog.getByRole('button', { name: 'Remove mark' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(mark).toHaveAttribute('aria-pressed', 'false');
  expect(await api.get('/api/positions/marked')).toEqual([]);
});
