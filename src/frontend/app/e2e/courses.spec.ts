import { test, expect, Page } from '@playwright/test';
import { board, Course, LINES, lineTitle, newCalcCourse, newCourse, playMove, signIn, solveLine } from './fixtures/courses';
import { expectState } from './fixtures/solver';
import { expectPieceOn } from './fixtures/board-view';

/**
 * Kurse von Ende zu Ende: lösen, Fortschritt, Fehlversuch, Wiedereinstieg, Durchsehen, Woodpecker, Kalkulations-Modus.
 * Jeder Test hat sein eigenes Konto und seinen eigenen Kurs (fixtures/courses.ts); geprüft wird, was der Nutzer sieht,
 * und danach der gespeicherte Stand (neu laden bzw. API).
 */

test.use({ locale: 'en-GB', viewport: { width: 1280, height: 900 } });

const [fork, backRank, ladder] = LINES;
const WP_ATTEMPT = /\/api\/woodpecker\/\d+\/attempts(\?|$)/;
const nextPuzzle = (page: Page) => page.locator('.psc-card').getByRole('button', { name: /Next puzzle/ });
const courseCard = (page: Page, c: { name: string }) => page.locator('mat-card.course-card').filter({ hasText: c.name });
const chapterRow = (page: Page, name: string) => page.locator('app-chapter-row').filter({ hasText: name });

/** Fehlzug, der die Dame stehen lässt: verloren, also ohne Gratis-Rücksprung sofort ein Fehlversuch. */
async function blunderFork(page: Page): Promise<void> {
  await expect(lineTitle(page)).toHaveText(fork.title, { timeout: 20_000 });
  await expectState(page, 'AWAITING_USER_MOVE', 20_000);
  const saved = page.waitForResponse(r => /\/api\/courses\/\d+\/results$/.test(r.url()) && r.request().method() === 'POST', { timeout: 40_000 });
  await playMove(page, 'd5', 'b4');
  expect((await saved).request().postDataJSON()).toMatchObject({ solved: false });
}

test('Linie lösen: Fortschritt in Löser, Detailseite, Liste und nach dem Neuladen', async ({ page }) => {
  const c = await newCourse();
  await signIn(page, c.api);
  await page.goto('/courses');
  await expect(courseCard(page, c).locator('.progress-label')).toHaveText('0/3');
  await courseCard(page, c).getByRole('button', { name: /Sequential/ }).click();
  await expect(page).toHaveURL(new RegExp('/courses/' + c.bookId + '/sequential')); // trennt „Klick ohne Wirkung“ von „Löser lädt nicht“

  await solveLine(page, fork);
  // Ohne Schlusskommentar geht es nach dem Countdown von selbst weiter.
  await expect(lineTitle(page)).toHaveText(backRank.title, { timeout: 15_000 });
  await page.getByRole('button', { name: 'Progress', exact: true }).click();
  const whole = page.locator('app-course-stats-panel .cs-scope').first();
  await expect(whole.locator('.lg.clean')).toContainText('1');
  await expect(whole.locator('.lg.total')).toHaveText('of 3');

  await page.getByRole('button', { name: 'To the course', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/courses/' + c.bookId + '$'));
  const checkDetail = async () => {
    await expect(page.locator('.head-card .progress-label')).toHaveText('1/3');
    await expect(chapterRow(page, 'Forks').locator('.chapter-label')).toHaveText('1/2');
    await expect(chapterRow(page, 'Mates').locator('.chapter-label')).toHaveText('0/1');
  };
  await checkDetail();
  await page.reload();
  await checkDetail();

  await page.locator('.back-btn').click();
  await expect(courseCard(page, c).locator('.progress-label')).toHaveText('1/3');
  await page.reload();
  await expect(courseCard(page, c).locator('.progress-label')).toHaveText('1/3');
  expect(await c.api.get('/api/courses/' + c.bookId + '/line-status')).toEqual({ solvedIds: [c.puzzles[0].id], failedIds: [] });
});

test('ganzer Kurs: nach der letzten Linie abgeschlossen, auch in der Liste', async ({ page }) => {
  const c = await newCourse();
  await signIn(page, c.api);
  await page.goto('/courses/' + c.bookId);
  await page.locator('.start-btn').click();
  await solveLine(page, fork);
  await solveLine(page, backRank);
  await expectState(page, 'SOLVED');
  await nextPuzzle(page).click();
  await solveLine(page, ladder);
  await nextPuzzle(page).click();
  await expect(page.locator('.ctx-done')).toContainText('Course completed!');

  await page.goto('/courses');
  await expect(courseCard(page, c).locator('.progress-label')).toHaveText('3/3');
  await expect(courseCard(page, c).locator('.done-hint')).toContainText('Course completed');
});

test('falscher Zug zählt als Fehlversuch: Löser, Statistik und Durchsehen zeigen ihn', async ({ page }) => {
  test.setTimeout(120_000);
  const c = await newCourse();
  await signIn(page, c.api);
  await page.goto('/courses/' + c.bookId + '/sequential');
  await blunderFork(page);

  await page.getByRole('button', { name: 'Give up' }).click();
  await expectState(page, 'FAILED');
  await page.getByRole('button', { name: 'Progress', exact: true }).click();
  const whole = page.locator('app-course-stats-panel .cs-scope').first();
  await expect(whole.locator('.lg.gaveup')).toContainText('1');
  await expect(whole.locator('.lg.clean')).toContainText('0');
  // Fehlzug und Aufgeben an derselben Aufgabe sind EIN Versuch.
  expect(await c.api.get('/api/courses/stats')).toMatchObject({ totalAttempts: 1, solved: 0 });

  await page.goto('/courses/' + c.bookId + '/browse');
  const row = page.locator('.line-row').filter({ hasText: fork.title });
  await expect(row.locator('.status-failed')).toContainText("Didn't manage it");
  await expect(page.locator('.line-row .status-failed .sr-only')).toHaveCount(1);

  await page.goto('/stats');
  await page.getByRole('radio', { name: /course/i }).click();
  const attempts = page.locator('.recent-table tr.mat-mdc-row');
  await expect(attempts).toHaveCount(1);
  await expect(attempts).toContainText(fork.title);
});

test('gescheiterte Linie: die Runde bringt sie nicht wieder, „Continue with remaining“ schon', async ({ page }) => {
  test.setTimeout(120_000);
  const c = await newCourse([fork]);
  await signIn(page, c.api);
  await page.goto('/courses/' + c.bookId + '/random');
  await blunderFork(page);
  await page.getByRole('button', { name: 'Give up' }).click();
  await expectState(page, 'FAILED');
  await nextPuzzle(page).click();
  await expect(page.locator('.ctx-done')).toContainText(/1 puzzles? still to solve/);

  await page.locator('.retry-failed').click();
  await solveLine(page, fork);
  await page.goto('/courses/' + c.bookId);
  await expect(page.locator('.head-card .progress-label')).toHaveText('1/1');
  expect(await c.api.get('/api/courses/' + c.bookId + '/line-status')).toEqual({ solvedIds: [c.puzzles[0].id], failedIds: [] });
});

test('Wiedereinstieg: weiter bei der ersten offenen Linie; Übersprungenes kommt wieder', async ({ page }) => {
  const c = await newCourse();
  await signIn(page, c.api);
  await page.goto('/courses/' + c.bookId + '/sequential');
  await solveLine(page, fork);
  await expect(lineTitle(page)).toHaveText(backRank.title, { timeout: 15_000 });
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(lineTitle(page)).toHaveText(ladder.title);
  await expect(page.locator('app-book-context-card .meta-chapter')).toHaveText('Mates');

  await page.goto('/courses');
  await courseCard(page, c).getByRole('button', { name: /Sequential/ }).click();
  await expect(page).toHaveURL(new RegExp('/courses/' + c.bookId + '/sequential')); // trennt „Klick ohne Wirkung“ von „Löser lädt nicht“
  await expect(lineTitle(page)).toHaveText(backRank.title);
  await expectPieceOn(board(page), 'd1', 'white');

  // Kapitelstart: nur dieses Kapitel, also gleich die dritte Linie.
  await page.goto('/courses/' + c.bookId);
  await chapterRow(page, 'Mates').getByRole('button', { name: 'Start chapter' }).click();
  await expect(lineTitle(page)).toHaveText(ladder.title);
});

test('Kurs durchsehen: Linien über Kapitelgrenzen, Züge vor und zurück, nichts wird gewertet', async ({ page }) => {
  const c = await newCourse();
  await signIn(page, c.api);
  await page.goto('/courses/' + c.bookId);
  await page.locator('.browse-btn').click();
  await expect(page.locator('.line-row')).toHaveCount(3);
  await expect(page.locator('.chapter-head')).toHaveText(['Forks', 'Mates']);

  const active = page.locator('.line-row.active');
  await page.locator('.line-item').filter({ hasText: fork.title }).click();
  await expect(active).toContainText(fork.title);
  await page.getByRole('button', { name: 'Last move' }).click();
  await expectPieceOn(board(page), 'h5', 'white');
  await expectPieceOn(board(page), 'e7', 'black');
  await page.locator('.move-strip .san').first().click();
  await expectPieceOn(board(page), 'f6', 'white');
  await expectPieceOn(board(page), 'h5', 'black');
  await page.getByRole('button', { name: 'First move' }).click();
  await expectPieceOn(board(page), 'd5', 'white');

  await page.getByRole('button', { name: 'Next line' }).click();
  await expect(active).toContainText(backRank.title);
  await page.getByRole('button', { name: 'Next line' }).click();
  await expect(active).toContainText(ladder.title);
  await expectPieceOn(board(page), 'b6', 'white');
  await expect(page.getByRole('button', { name: 'Next line' })).toBeDisabled();

  // Die Statussymbole stammen vom Seitenaufbau: neu laden, damit sie den gespeicherten Stand zeigen.
  await page.reload();
  await expect(page.locator('.line-row')).toHaveCount(3);
  await expect(page.locator('.line-row .status-icon mat-icon')).toHaveCount(0);
  // Weder gelöst noch gescheitert: auch ein Fehlversuch darf beim Durchsehen nicht gebucht werden.
  expect(await c.api.get('/api/courses/' + c.bookId + '/line-status')).toEqual({ solvedIds: [], failedIds: [] });
  expect(await c.api.get('/api/courses/stats')).toMatchObject({ totalAttempts: 0 });
});

/** „Neues Training“ mit genau diesem Kurs, Art „Fixed set“ (Zyklus 1 hat dort einen Fortschrittsbalken). */
async function createFixedPlan(page: Page, c: Course): Promise<void> {
  await page.goto('/woodpecker');
  await page.getByRole('button', { name: 'New training' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: /Fixed set/ }).check();
  await expect(dialog.getByRole('button', { name: 'Start training' })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: new RegExp(c.name) }).check();
  await expect(dialog.locator('.why')).toHaveText('3 puzzles selected');
  await dialog.getByRole('button', { name: 'Start training' }).click();
}

test('Woodpecker: Training anlegen, eine Aufgabe lösen, Fortschritt des Zyklus', async ({ page }) => {
  const c = await newCourse();
  await signIn(page, c.api);
  await createFixedPlan(page, c);
  const plan = page.locator('mat-card.plan');
  await expect(plan).toContainText('Cycle 1 of 7');
  await expect(plan.locator('.state')).toContainText('0 of 3 done');

  await plan.getByRole('link', { name: /Continue/ }).click();
  await expect(page.locator('.wp-meta')).toContainText('0 of 3 done');
  await solveLine(page, fork, WP_ATTEMPT);
  await expect(page.locator('.wp-meta')).toContainText('1 of 3 done');
  await expect(lineTitle(page)).toHaveText(backRank.title, { timeout: 15_000 });

  await page.getByRole('button', { name: 'To the overview', exact: true }).click();
  await expect(plan.locator('.state')).toContainText('1 of 3 done');
  await page.reload();
  await expect(plan.locator('.state')).toContainText('1 of 3 done');
  const [saved] = await c.api.get('/api/woodpecker');
  expect(saved).toMatchObject({ setSize: 3, currentCycle: 1, status: 'solving' });
  expect(saved.cycles[0]).toMatchObject({ attempted: 1, solved: 1 });
});

test('Woodpecker: nach der letzten Aufgabe ist der Zyklus fertig und die Pause beginnt', async ({ page }) => {
  const c = await newCourse();
  await signIn(page, c.api);
  const { id } = await c.api.post('/api/woodpecker', { sources: [{ bookId: c.bookId, chapters: null }], startedAt: null });
  await page.goto('/woodpecker/' + id + '/solve');
  for (const line of LINES) {
    await solveLine(page, line, WP_ATTEMPT);
    if (line !== fork) await nextPuzzle(page).click();
  }
  await expect(page.locator('.wp-done')).toContainText('Cycle 1 is finished');
  await page.goto('/woodpecker');
  await expect(page.locator('mat-card.plan .chip')).toHaveText('Break');
  await expect(page.getByRole('button', { name: /Start cycle 2/ })).toBeDisabled();
});

test('Kalkulations-Modus: Züge, Abzweigung, Festlegung und Bewertung stehen nach dem Neuladen noch da', async ({ page }) => {
  const c = await newCalcCourse(['2r3k1/pp3ppp/2n5/3p4/3P4/2PB4/P4PPP/4R1K1 w - - 0 1', '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1']);
  await signIn(page, c.api);
  await page.goto('/courses');
  await expect(courseCard(page, c).locator('.progress-label')).toHaveText('0/2');
  await courseCard(page, c).getByRole('button', { name: /Calculate/ }).click();
  await expect(page).toHaveURL(new RegExp('/courses/' + c.bookId + '/calc'));
  await expect(page.locator('.cl-empty')).toBeVisible();

  const moves = (i: number) => page.locator('.cl-line').nth(i).locator('.cl-move');
  await playMove(page, 'd3', 'f5');
  await expect(moves(0)).toHaveText([/Bf5$/]);
  await playMove(page, 'c8', 'd8');
  await expect(moves(0)).toHaveText([/Bf5$/, /Rd8$/]);
  await expectPieceOn(board(page), 'd3', 'white'); // das Brett bleibt auf der Ausgangsstellung
  await page.getByRole('button', { name: 'New line from the start' }).click();
  await playMove(page, 'a2', 'a4');
  await expect(page.locator('.cl-line')).toHaveCount(2);

  await page.locator('.cl-line').first().getByRole('button', { name: 'Mark as my choice' }).click();
  await expect(page.locator('.calc-review-chip--set')).toContainText('Bf5');
  await page.locator('.calc-result-btn').click();
  await page.locator('.cg-option').filter({ hasText: 'Solved — main and side lines' }).click();
  await expect(page.locator('.calc-review-score')).toHaveText('4 / 4');
  await expect(page.locator('.calc-foot')).toContainText('1 of 2 worked on');
  await expect(page.locator('.calc-foot')).toContainText(/Saved \d/);
  // Gespeichert wird verzögert: erst neu laden, wenn alles beim Server liegt.
  const { positions } = await c.api.get('/api/calculations/books/' + c.bookId);
  await expect.poll(() => c.api.get('/api/calculations/positions/' + positions[0].id))
    .toMatchObject({ treeJson: expect.stringContaining('a4'), chosenUci: 'd3f5', grade: 4 });

  // Der Einstieg führt zur ersten offenen Stellung, das ist jetzt die zweite; die bearbeitete liegt davor.
  await page.reload();
  await expect(page.locator('.calc-bar-count').first()).toHaveText('2 / 2');
  await expect(page.locator('.cl-empty')).toBeVisible();
  await page.getByRole('button', { name: 'Previous position' }).first().click();
  await expect(page.locator('.cl-line')).toHaveCount(2);
  await expect(moves(0)).toHaveText([/Bf5$/, /Rd8$/]);
  await expect(moves(1)).toHaveText([/a4$/]);
  await expect(page.locator('.calc-review-chip--set')).toContainText('Bf5');
  await expect(page.locator('.calc-review-score')).toHaveText('4 / 4');

  await page.goto('/courses');
  await expect(courseCard(page, c).locator('.progress-label')).toHaveText('1/2');
  await expect(courseCard(page, c).locator('.calc-points')).toContainText('4 / 8');
});

// PRODUKTFEHLER (5 von 5 Läufen): calculation.component.ts onPageHide() schickt den offenen Baum beim Neuladen über den
// HttpClient los; ohne keepalive kommt die Anfrage beim Entladen nicht an (Gegenprobe mit keepalive: Zug gespeichert).
// Angemeldet fehlt danach alles aus den letzten 1,2 s (CalcTreeSaver.AUTOSAVE_MS). Nach der Behebung fixme entfernen.
test.fixme('Kalkulations-Modus: ein Zug direkt vor dem Neuladen geht nicht verloren', async ({ page }) => {
  const c = await newCalcCourse(['2r3k1/pp3ppp/2n5/3p4/3P4/2PB4/P4PPP/4R1K1 w - - 0 1']);
  await signIn(page, c.api);
  await page.goto('/courses/' + c.bookId + '/calc');
  await playMove(page, 'd3', 'f5');
  await expect(page.locator('.cl-move')).toHaveText([/Bf5$/]);
  await page.reload();
  await expect(page.locator('.cl-move')).toHaveText([/Bf5$/]);
});
