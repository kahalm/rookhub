import { test, expect, Page, Response } from '@playwright/test';
import { adminApi, newUserApi, upload } from './fixtures/api';
import {
  AREAS, Call, closeAll, createGame, fillLogin, logoutByMenu, openAs, openMenu, raw,
} from './fixtures/permissions';

/**
 * Rechte: fremde Daten (Oberfläche und API), Anmeldesperre mit Rücksprung, Admin-Bereich, Kursfreigabe über eine Gruppe,
 * Abmelden, abgelaufenes und abgelehntes Token. Jeder Test legt eigene Konten an. Braucht den E2E-Stack (compose.e2e.yml).
 */
test.use({ locale: 'de-DE' });

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
/** Text irgendwo auf der Seite, auch in Eingabefeldern (Aufgabenblatt-Überschrift). */
async function expectNotShown(page: Page, secret: string): Promise<void> {
  await expect(page.locator('body')).not.toContainText(secret);
  expect(await page.locator('input, textarea').evaluateAll(els => els.map(e => (e as HTMLInputElement).value).join('\n'))).not.toContain(secret);
}
const BLOCKED = 'Dieser Bereich ist für dein Konto nicht freigeschaltet.';

test.describe('Fremde Daten', () => {
  for (const area of AREAS) {
    test(area.name + ': fremdes Konto sieht, ändert und löscht nichts', async ({ browser, baseURL }) => {
      const [owner, stranger] = await Promise.all([newUserApi(), newUserApi()]);
      const secret = 'Privat ' + uid();
      const own = 'Eigen ' + uid();
      const item = await area.create(owner, secret);
      await area.create(stranger, own);

      const a = await openAs(browser, baseURL!, owner.auth);
      const b = await openAs(browser, baseURL!, stranger.auth);
      try {
        // Gegenprobe: dem Besitzer zeigt dieselbe Adresse seine Daten.
        await a.page.goto(item.pages[0].url);
        await expect(a.page.getByText(secret).first()).toBeVisible();

        const snapshot = () => Promise.all(item.reads.map(async path => {
          const r = await raw(owner.auth!.token, { method: 'GET', path });
          expect(r.status, 'Besitzer liest ' + path).toBe(200);
          return r.text;
        }));
        const before = await snapshot();
        expect(before[0]).toContain(secret);

        for (const p of item.pages) {
          // Der Ablehnungstext ist teils der allgemeine Ladefehler: erst der Status zeigt, dass das Recht abgelehnt hat.
          const statuses: number[] = [];
          const collect = (r: Response) => {
            const path = new URL(r.url()).pathname;
            if (r.request().method() === 'GET' && (path === item.reads[0] || path.startsWith(item.reads[0] + '/'))) statuses.push(r.status());
          };
          b.page.on('response', collect);
          await b.page.goto(p.url);
          await expect(b.page.getByText(p.denied).first(), p.url).toBeVisible();
          b.page.off('response', collect);
          expect(statuses.length, p.url + ' fragt den Datensatz ab').toBeGreaterThan(0);
          expect(statuses.filter(s => s !== 403 && s !== 404), p.url + ' → ' + statuses).toEqual([]);
          await expectNotShown(b.page, secret);
        }
        // Übersicht: das eigene steht da (also ist sie geladen), das fremde nicht.
        await b.page.goto(item.listUrl);
        await expect(b.page.getByText(own).first()).toBeVisible();
        await expectNotShown(b.page, secret);

        const attempts: Call[] = [...item.reads.map(path => ({ method: 'GET', path }) as Call), ...item.writes];
        for (const c of attempts) {
          const r = await raw(stranger.auth!.token, c);
          expect([403, 404], 'fremd: ' + c.method + ' ' + c.path + ' → ' + r.status).toContain(r.status);
          expect(r.text).not.toContain(secret);
          expect((await raw(null, c)).status, 'abgemeldet: ' + c.method + ' ' + c.path).toBe(401);
        }

        expect(await snapshot()).toEqual(before);
        await a.page.reload();
        await expect(a.page.getByText(secret).first()).toBeVisible();

        // Dieselben Aufrufe gehen beim Besitzer durch: abgelehnt hat oben das Recht, nicht ein falscher Rumpf.
        for (const c of item.writes) {
          const r = await raw(owner.auth!.token, c);
          expect(r.status, 'Besitzer: ' + c.method + ' ' + c.path + ' → ' + r.text.slice(0, 200)).toBeLessThan(300);
        }
      } finally {
        await closeAll(a, b);
      }
    });
  }
});

test.describe('Anmeldung', () => {
  test('geschützte Seite führt zur Anmeldung und danach zurück ans Ziel', async ({ page }) => {
    const user = await newUserApi();
    const name = 'Rücksprung ' + uid();
    const ws = await user.post('/api/worksheets', { name, perPage: 6 });

    await page.goto('/worksheets/' + ws.id + '?von=e2e');
    await expect(page).toHaveURL(u => u.pathname === '/login' && u.searchParams.get('returnUrl') === '/worksheets/' + ws.id + '?von=e2e');
    await expect(page.locator('.auth-required')).toContainText('Aufgabenblätter');
    await expectNotShown(page, name);

    await fillLogin(page, user.auth!.username);
    await expect(page).toHaveURL(u => u.pathname === '/worksheets/' + ws.id && u.searchParams.get('von') === 'e2e');
    await expect(page.getByText(name).first()).toBeVisible();

    // Die Anmeldung hält: nach dem Neuladen kommt man direkt ans Ziel.
    await page.reload();
    await expect(page.getByText(name).first()).toBeVisible();
    await expect(page).toHaveURL(/\/worksheets\//);
  });

  test('Abmelden räumt den Zugang, die Zurück-Taste zeigt nichts Privates', async ({ page }) => {
    const user = await newUserApi();
    const secret = 'Privat ' + uid();
    const gameId = await createGame(user, secret);

    await page.goto('/games');
    await expect(page).toHaveURL(/\/login\?/);
    await fillLogin(page, user.auth!.username);
    await expect(page).toHaveURL(/\/games$/);
    await page.getByText(secret).first().click();
    await expect(page).toHaveURL(new RegExp('/games/' + gameId + '(\\?|$)'));
    await expect(page.getByText(secret).first()).toBeVisible();

    const ended = page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/auth/rh-session/end');
    await logoutByMenu(page);
    expect((await ended).status()).toBe(204);
    await expect(page).toHaveURL(/\/login$/);
    expect(await page.evaluate(() => localStorage.getItem('rookhub_user'))).toBeNull();
    // Auch sonst liegt nichts Privates mehr im Speicher des Geräts.
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toContain(secret);

    await page.goBack();
    await expect(page).toHaveURL(/\/login\?/);
    await expect(page.locator('app-login')).toBeVisible();
    await expectNotShown(page, secret);

    // Direkt und nach dem Neuladen ebenso. Das Cookie der geteilten Anmeldung ist in diesem Stack abgeschaltet
    // (Auth:SharedSessionDomain fehlt); geprüft ist oben nur, dass das Abmelden sie beim Server beendet.
    await page.goto('/games/' + gameId);
    await expect(page).toHaveURL(/\/login\?/);
    await page.reload();
    await expect(page.locator('app-login')).toBeVisible();
    await expectNotShown(page, secret);
  });

  test('abgelaufenes Token führt zur Anmeldung und danach zurück', async ({ browser, baseURL }) => {
    const user = await newUserApi();
    const secret = 'Privat ' + uid();
    const gameId = await createGame(user, secret);
    const [head, body, signature] = user.auth!.token.split('.');
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
    const old = { ...claims, exp: Math.floor(Date.now() / 1000) - 3600 };
    const expired = [head, Buffer.from(JSON.stringify(old)).toString('base64url'), signature].join('.');

    const { context, page } = await openAs(browser, baseURL!, { ...user.auth!, token: expired });
    try {
      await page.goto('/games/' + gameId);
      await expect(page).toHaveURL(u => u.pathname === '/login' && u.searchParams.get('returnUrl') === '/games/' + gameId);
      await expectNotShown(page, secret);
      expect(await page.evaluate(() => localStorage.getItem('rookhub_user'))).toBeNull();

      await fillLogin(page, user.auth!.username);
      await expect(page).toHaveURL(new RegExp('/games/' + gameId + '$'));
      await expect(page.getByText(secret).first()).toBeVisible();
    } finally {
      await closeAll({ context });
    }
  });

  test('vom Server abgelehntes Token meldet ab', async ({ browser, baseURL }) => {
    const user = await newUserApi();
    const secret = 'Privat ' + uid();
    const gameId = await createGame(user, secret);
    // Ablauf noch gültig, Signatur falsch: nur der Server merkt es.
    const parts = user.auth!.token.split('.');
    const forged = [parts[0], parts[1], parts[2].split('').reverse().join('')].join('.');
    const rejected = await raw(forged, { method: 'GET', path: '/api/games/' + gameId });
    expect(rejected.status).toBe(401);
    expect(rejected.challenge).toContain('invalid_token');

    const { context, page } = await openAs(browser, baseURL!, { ...user.auth!, token: forged });
    try {
      await page.goto('/games/' + gameId);
      await expect(page).toHaveURL(/\/login/);
      await expect(page.locator('app-login')).toBeVisible();
      await expectNotShown(page, secret);
      expect(await page.evaluate(() => localStorage.getItem('rookhub_user'))).toBeNull();

      await fillLogin(page, user.auth!.username);
      await expect(page).not.toHaveURL(/\/login/);
      await page.goto('/games/' + gameId);
      await expect(page.getByText(secret).first()).toBeVisible();
    } finally {
      await closeAll({ context });
    }
  });
});

test.describe('Admin-Bereich', () => {
  test('Admin-Seiten und Menüpunkt fehlen dem normalen Nutzer, der Admin hat beide', async ({ browser, baseURL }) => {
    const [user, admin] = await Promise.all([newUserApi(), adminApi()]);
    const u = await openAs(browser, baseURL!, user.auth);
    const a = await openAs(browser, baseURL!, admin.auth);
    try {
      for (const url of ['/admin', '/admin?tab=users', '/admin?tab=engines']) {
        await u.page.goto(url);
        await expect(u.page, url).toHaveURL(/\/dashboard$/);
        await expect(u.page.getByText(BLOCKED)).toBeVisible();
        await expect(u.page.locator('app-admin')).toHaveCount(0);
      }
      await openMenu(u.page);
      await expect(u.page.getByRole('menuitem', { name: /Admin/ })).toHaveCount(0);

      await a.page.goto('/dashboard');
      await openMenu(a.page);
      await a.page.getByRole('menuitem', { name: /Admin/ }).click();
      await expect(a.page).toHaveURL(/\/admin/);
      await expect(a.page.getByRole('tab', { name: 'Gruppen' })).toBeVisible();
    } finally {
      await closeAll(u, a);
    }
  });

  test('gefälschtes Admin-Kennzeichen im Gerätespeicher öffnet die Admin-Seite nicht', async ({ browser, baseURL }) => {
    const user = await newUserApi();
    const { context, page } = await openAs(browser, baseURL!, { ...user.auth!, isAdmin: true });
    try {
      await page.goto('/admin?tab=users');
      await expect(page).toHaveURL(/\/dashboard$/);
      await expect(page.getByText(BLOCKED)).toBeVisible();
      await expect(page.locator('app-admin')).toHaveCount(0);
    } finally {
      await closeAll({ context });
    }
  });

  test('auch mit gefälschter Rechte-Antwort liefert der Server der Admin-Seite nichts', async ({ browser, baseURL }) => {
    const user = await newUserApi();
    // Ohne Service Worker: seine Anfragen gingen an page.route vorbei.
    const { context, page } = await openAs(browser, baseURL!, { ...user.auth!, isAdmin: true }, { serviceWorkers: 'block' });
    try {
      await page.route('**/api/auth/permissions', route => route.fulfill({ json: { isAdmin: true, permissions: [] } }));
      const answers: string[] = [];
      page.on('response', r => {
        const path = new URL(r.url()).pathname;
        if (path.startsWith('/api/admin/')) answers.push(r.status() + ' ' + path);
      });
      const users = page.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/users');
      await page.goto('/admin?tab=users');
      expect((await users).status()).toBe(403);

      const tab = page.locator('app-admin-users-tab');
      await expect(tab.locator('mat-paginator')).toBeVisible(); // fertig geladen, kein Ladekreis mehr
      await expect(tab.locator('tr.mat-mdc-row, .user-card')).toHaveCount(0);
      expect(answers.filter(a => !a.startsWith('403 '))).toEqual([]);
    } finally {
      await closeAll({ context });
    }
  });

  test('Admin-Endpunkte lehnen normale Nutzer ab, auch die schreibenden', async () => {
    const [user, victim, admin] = await Promise.all([newUserApi(), newUserApi(), adminApi()]);
    const me = user.auth!.userId;
    const other = victim.auth!.userId;
    const groupName = 'e2e-rechte-' + uid();
    const groups = await admin.get<any[]>('/api/admin/groups');
    const roles = await admin.get<any[]>('/api/admin/roles');
    const everyone = groups.find(g => g.isEveryone).id;

    const reads = ['users', 'groups', 'roles', 'books', 'config', 'puzzles/count', 'groups/' + everyone + '/members', 'users/' + other + '/roles'];
    const calls: Call[] = [
      ...reads.map(p => ({ method: 'GET', path: '/api/admin/' + p }) as Call),
      { method: 'PUT', path: '/api/admin/users/' + me + '/admin', body: { isAdmin: true } },
      { method: 'POST', path: '/api/admin/users/' + me + '/toggle-admin' },
      { method: 'PUT', path: '/api/admin/users/' + me + '/roles', body: { roleIds: roles.map(r => r.id) } },
      { method: 'POST', path: '/api/admin/groups', body: { name: groupName } },
      { method: 'POST', path: '/api/admin/users/' + other + '/impersonate' },
      { method: 'POST', path: '/api/admin/users/' + other + '/password-reset-link' },
      { method: 'POST', path: '/api/admin/users/' + other + '/lock', body: {} },
      { method: 'DELETE', path: '/api/admin/users/' + other },
    ];
    for (const c of calls) {
      const r = await raw(user.auth!.token, c);
      expect(r.status, 'Nutzer: ' + c.method + ' ' + c.path).toBe(403);
      // Einsteigen und Reset-Link wirken nur über ihre Antwort: sie darf weder Token noch Link tragen.
      expect(r.text, c.path).not.toMatch(/"(token|link)"/i);
      expect((await raw(null, c)).status, 'abgemeldet: ' + c.method + ' ' + c.path).toBe(401);
    }
    for (const p of reads) {
      expect((await raw(admin.auth!.token, { method: 'GET', path: '/api/admin/' + p })).status, 'Admin: ' + p).toBe(200);
    }

    // Keiner der ändernden Aufrufe hat gewirkt.
    const listed = await admin.get('/api/admin/users?search=' + user.auth!.username);
    expect(listed.items.map((i: any) => [i.id, i.isAdmin])).toEqual([[me, false]]);
    expect((await admin.get('/api/admin/users/' + me + '/roles')).roleIds).toEqual([]);
    expect((await admin.get<any[]>('/api/admin/groups')).some(g => g.name === groupName)).toBe(false);
    expect((await raw(victim.auth!.token, { method: 'GET', path: '/api/profile' })).status).toBe(200);
    const login = await raw(null, { method: 'POST', path: '/api/auth/login', body: { username: victim.auth!.username, password: 'Test1234!' } });
    expect(login.status).toBe(200);
  });
});

/** Buch und Gruppe des Gruppenkurs-Tests. Aufgeräumt wird in afterEach: das läuft auch nach einem Zeitlimit. */
const leftovers: { token: string; path: string }[] = [];
test.afterEach(async () => {
  const results: string[] = [];
  for (const { token, path } of leftovers.splice(0)) {
    const { status } = await raw(token, { method: 'DELETE', path });
    if (status >= 300 && status !== 404) results.push(status + ' ' + path);
  }
  expect(results, 'nicht aufgeräumt').toEqual([]);
});

test('Kurs für eine Gruppe: Mitglied sieht ihn, Nichtmitglied nicht, nach dem Entzug ist er wieder weg', async ({ browser, baseURL }) => {
  test.slow(); // drei Konten, zwei Admin-Reiter, sieben Seitenaufrufe
  const [admin, member, outsider] = await Promise.all([adminApi(), newUserApi(), newUserApi()]);
  const title = 'Gruppenkurs ' + uid();
  const groupName = 'Gruppe ' + uid();
  const pgn = '[Event "E2E"]\n[Round "001.001"]\n[White "Grundreihe"]\n[Black "Matt"]\n[Result "*"]\n[SetUp "1"]\n'
    + '[FEN "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"]\n\n1. Rd8# *\n';
  const bookId = (await admin.post('/api/admin/books/import', upload('files', pgn, 'e2e-rechte-' + uid() + '.pgn'))).books[0].bookId as number;
  leftovers.push({ token: admin.auth!.token, path: '/api/admin/books/' + bookId });
  await admin.put('/api/admin/books/' + bookId, { displayName: title });
  const group = await admin.post('/api/admin/groups', { name: groupName });
  leftovers.push({ token: admin.auth!.token, path: '/api/admin/groups/' + group.id });
  await admin.post('/api/admin/groups/' + group.id + '/members/' + member.auth!.userId);

  const a = await openAs(browser, baseURL!, admin.auth, { serviceWorkers: 'block' });
  const m = await openAs(browser, baseURL!, member.auth);
  const o = await openAs(browser, baseURL!, outsider.auth);
  const card = (page: Page) => page.locator('app-course-card').filter({ hasText: title });
  const detail: Call = { method: 'GET', path: '/api/courses/' + bookId };
  /** Kein Zugriff: Übersicht geladen und ohne den Kurs, Adresse gesperrt, API 404. */
  const expectNoAccess = async (page: Page, token: string) => {
    const list = page.waitForResponse(r => new URL(r.url()).pathname === '/api/courses');
    await page.goto('/courses');
    expect((await list).status()).toBe(200);
    await expect(page.locator('app-course-list .courses-container')).toBeVisible();
    await expect(page.locator('app-course-list app-loading-spinner')).toHaveCount(0);
    await expect(card(page)).toHaveCount(0);
    await page.goto('/courses/' + bookId);
    await expect(page.getByText('Kurse konnten nicht geladen werden').first()).toBeVisible();
    await expectNotShown(page, title);
    expect((await raw(token, detail)).status).toBe(404);
    expect((await raw(token, { method: 'GET', path: detail.path + '/puzzles' })).status).toBe(404);
  };
  try {
    // Der gemeinsame Stack sammelt Bücher, und der Reiter zeichnet alle ungeteilt (bei 274 Büchern steht die Seite rund
    // 8 s): von der echten Antwort bleibt nur das eigene Buch. Alles andere, auch PUT …/groups, geht unverändert durch.
    await a.page.route(url => url.pathname === '/api/admin/books', async route => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response = await route.fetch();
      const books: { displayName: string }[] = await response.json();
      await route.fulfill({ response, json: books.filter(b => b.displayName === title) });
    });

    // Vor der Freigabe sieht ihn auch das Mitglied nicht.
    await expectNoAccess(m.page, member.auth!.token);

    // Freigeben: Admin → Bücher → „Sichtbar für“.
    await a.page.goto('/admin?tab=books');
    await a.page.locator('app-admin-books-tab .book-search input').fill(title);
    const row = a.page.locator('app-admin-books-tab tr.mat-mdc-row').filter({ hasText: title });
    await expect(row).toHaveCount(1);
    await row.locator('.mat-column-groups mat-select').click();
    const saved = a.page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/admin/books/' + bookId + '/groups'));
    await a.page.getByRole('option', { name: groupName, exact: true }).click();
    expect((await saved).ok()).toBe(true);
    await a.page.keyboard.press('Escape');
    await a.page.reload();
    await a.page.locator('app-admin-books-tab .book-search input').fill(title);
    await expect(row.locator('.mat-column-groups mat-select')).toContainText(groupName);

    await m.page.goto('/courses');
    await expect(card(m.page)).toBeVisible();
    await card(m.page).getByRole('link', { name: title }).click();
    await expect(m.page).toHaveURL(new RegExp('/courses/' + bookId + '$'));
    await expect(m.page.getByRole('heading', { name: title })).toBeVisible();
    expect((await raw(member.auth!.token, detail)).status).toBe(200);
    await expectNoAccess(o.page, outsider.auth!.token);

    // Entziehen: Admin → Gruppen → Mitglied entfernen.
    await a.page.goto('/admin?tab=groups');
    const groupRow = a.page.locator('app-admin-groups-tab tr.mat-mdc-row').filter({ hasText: groupName });
    await groupRow.getByRole('button', { name: 'Mitglieder verwalten' }).click();
    const chip = a.page.locator('app-admin-groups-tab .member-panel mat-chip').filter({ hasText: member.auth!.username });
    await chip.getByRole('button', { name: 'Entfernen' }).click();
    const confirm = a.page.locator('app-confirm-dialog');
    await expect(confirm).toContainText(member.auth!.username);
    await confirm.getByRole('button', { name: 'OK' }).click();
    await expect(chip).toHaveCount(0);
    expect(await admin.get<any[]>('/api/admin/groups/' + group.id + '/members')).toEqual([]);

    await expectNoAccess(m.page, member.auth!.token);
  } finally {
    await closeAll(a, m, o);
  }
});
