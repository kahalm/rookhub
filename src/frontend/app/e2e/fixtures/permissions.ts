import { Browser, BrowserContext, BrowserContextOptions, Page, expect } from '@playwright/test';
import { API_BASE, Api, upload } from './api';
import { AuthResponse } from './auth.fixture';

/** Hilfen für permissions.spec.ts: private Daten je Bereich, rohe API-Aufrufe (mit Statuscode statt Ausnahme), Anmeldung. */

export const PASSWORD = 'Test1234!'; // wie uniqueUser() in auth.fixture.ts

export interface Call { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: string; body?: unknown }

/** Ein Aufruf, der NIE wirft: gefragt ist gerade der Statuscode. 429 (gemeinsamer Stack) ist kein Ergebnis → wiederholen. */
export async function raw(token: string | null, c: Call): Promise<{ status: number; text: string; challenge: string }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(API_BASE + c.path, {
      method: c.method,
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(c.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: c.body === undefined ? undefined : JSON.stringify(c.body),
    });
    const text = await res.text();
    if (res.status === 429 && attempt < 5) {
      await new Promise(r => setTimeout(r, 5_000 * (attempt + 1)));
      continue;
    }
    return { status: res.status, text, challenge: res.headers.get('www-authenticate') ?? '' };
  }
}

/** Eigener Browser-Kontext; die Anmeldung steht EINMAL im localStorage (kein addInitScript: das meldete nach dem Abmelden wieder an). */
export async function openAs(
  browser: Browser, baseURL: string, auth: AuthResponse | null, options: BrowserContextOptions = {},
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    ...options,
    baseURL,
    locale: 'de-DE',
    storageState: {
      cookies: [],
      origins: auth ? [{ origin: new URL(baseURL).origin, localStorage: [{ name: 'rookhub_user', value: JSON.stringify(auth) }] }] : [],
    },
  });
  return { context, page: await context.newPage() };
}

/** Schließt Kontexte, ohne zu werfen: nach einem Zeitlimit sind sie schon zu, und der Fehler verdeckte die eigentliche Stelle. */
export async function closeAll(...opened: { context: BrowserContext }[]): Promise<void> {
  await Promise.all(opened.map(o => o.context.close().catch(() => undefined)));
}

export async function fillLogin(page: Page, username: string, password = PASSWORD): Promise<void> {
  const form = page.locator('app-login mat-card');
  await form.getByLabel('Benutzername oder E-Mail').fill(username);
  await form.locator('input[name="password"]').fill(password);
  await form.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

export async function openMenu(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Konto' })).toBeVisible();
}

export async function logoutByMenu(page: Page): Promise<void> {
  await openMenu(page);
  await page.getByRole('menuitem', { name: 'Konto' }).click();
  await page.getByRole('menuitem', { name: 'Abmelden' }).click();
}

/** Was von einem privaten Datensatz geprüft wird. */
export interface PrivateItem {
  /** Lesewege der API; die Antworten des Besitzers sind zugleich der Vergleichsstand „unverändert“. */
  reads: string[];
  /** Ändern, zuletzt löschen — in dieser Reihenfolge, damit die Gegenprobe des Besitzers alle durchspielen kann. */
  writes: Call[];
  /** Adressen in der Oberfläche samt dem, was ein Fremder dort liest. */
  pages: { url: string; denied: string | RegExp }[];
  listUrl: string;
}

export interface Area { name: string; create(owner: Api, label: string): Promise<PrivateItem> }

const FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';
const pgnOf = (label: string) => '[Event "E2E"]\n[White "' + label + '"]\n[Black "Schwarz, Emil"]\n[Result "1-0"]\n[Date "2026.10.10"]\n\n'
  + '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0\n';

export async function createGame(owner: Api, label: string): Promise<number> {
  return (await owner.post('/api/games/import', { pgn: pgnOf(label) })).ids[0];
}

export const AREAS: Area[] = [
  {
    name: 'Partie',
    async create(owner, label) {
      const id = await createGame(owner, label);
      const api = '/api/games/' + id;
      return {
        reads: [api],
        writes: [
          { method: 'PUT', path: api, body: { pgn: pgnOf('Fremder Eingriff') } },
          { method: 'DELETE', path: api + '/share' },
          { method: 'DELETE', path: api },
        ],
        pages: [
          { url: '/games/' + id, denied: 'Diese Partie gibt es nicht oder nicht mehr.' },
          { url: '/games/' + id + '/edit', denied: 'Partie nicht gefunden.' },
        ],
        listUrl: '/games',
      };
    },
  },
  {
    name: 'Repertoire',
    async create(owner, label) {
      const rep = await owner.post('/api/repertoires', { name: label, description: '', isPublic: false, kind: 'Opening' });
      const api = '/api/repertoires/' + rep.id;
      const file = await owner.post(api + '/files', upload('file', pgnOf(label), 'privat.pgn'));
      return {
        reads: [api, api + '/pgn', api + '/files/' + file.id],
        writes: [
          { method: 'PUT', path: api, body: { name: 'Fremder Eingriff', isPublic: true } },
          { method: 'DELETE', path: api + '/files/' + file.id },
          { method: 'DELETE', path: api },
        ],
        pages: [{ url: '/repertoires/' + rep.id, denied: /Konnte nicht geladen werden/ }],
        listUrl: '/repertoires',
      };
    },
  },
  {
    name: 'Aufgabenblatt',
    async create(owner, label) {
      const ws = await owner.post('/api/worksheets', { name: label, perPage: 6 });
      const api = '/api/worksheets/' + ws.id;
      const add: Call = { method: 'POST', path: '/api/worksheets/items', body: { worksheetId: ws.id, items: [{ fen: FEN, heading: label }] } };
      await owner.post(add.path, add.body);
      const itemId = (await owner.get(api)).items[0].id;
      return {
        reads: [api],
        writes: [
          { method: 'PUT', path: api, body: { name: 'Fremder Eingriff' } },
          { ...add, body: { worksheetId: ws.id, items: [{ fen: '8/8/8/4k3/8/8/4P3/4K3 w - - 0 1', heading: 'fremd' }] } },
          { method: 'DELETE', path: api + '/items/' + itemId },
          { method: 'DELETE', path: api + '/items' },
          { method: 'DELETE', path: api },
        ],
        pages: [
          { url: '/worksheets/' + ws.id, denied: 'Die Aufgabenblätter konnten nicht geladen werden.' },
          { url: '/worksheets/' + ws.id + '/print', denied: 'Die Aufgabenblätter konnten nicht geladen werden.' },
        ],
        listUrl: '/worksheets',
      };
    },
  },
  {
    name: 'Rekonstruktion',
    async create(owner, label) {
      const rc = await owner.post('/api/reconstructions', { title: label, white: 'A', black: 'B' });
      const api = '/api/reconstructions/' + rc.id;
      const part = { kind: 0, moves: 'e4 e5 Nf3 Nc6', continuesPrevious: true };
      const partId = (await owner.post(api + '/parts', part)).parts[0].id;
      return {
        reads: [api],
        writes: [
          { method: 'PUT', path: api, body: { title: 'Fremder Eingriff' } },
          { method: 'PUT', path: api + '/parts/' + partId, body: { ...part, moves: 'd4 d5' } },
          { method: 'POST', path: api + '/share' },
          { method: 'DELETE', path: api + '/parts/' + partId },
          { method: 'DELETE', path: api },
        ],
        pages: [{ url: '/reconstruct/' + rc.id, denied: /Diese Rekonstruktion gibt es nicht oder sie gehört jemand anderem/ }],
        listUrl: '/reconstruct',
      };
    },
  },
  {
    name: 'Analyse',
    async create(owner, label) {
      // Ohne Engine im Stack bleibt der Auftrag „gescheitert“ stehen — für die Zugriffsrechte genügt, dass es ihn gibt.
      const { id } = await owner.post('/api/game-analyses', { pgn: pgnOf('Weiss, Erna'), title: label });
      const api = '/api/game-analyses/' + id;
      return {
        reads: [api, api + '/evals'],
        writes: [
          { method: 'POST', path: api + '/restart' },
          { method: 'DELETE', path: api },
        ],
        pages: [{ url: '/analysis/games/' + id, denied: 'Diese Analyse gibt es nicht (mehr).' }],
        listUrl: '/analysis/games',
      };
    },
  },
  {
    name: 'privater Kurs',
    async create(owner, label) {
      const fd = new FormData();
      fd.append('name', label);
      const { bookId } = await owner.post('/api/courses', fd);
      const api = '/api/courses/' + bookId;
      await owner.post(api + '/lines', { chapter: 'Woche 1', text: FEN + ' Weiß am Zug' });
      const lines = api + '/lines?chapter=' + encodeURIComponent('Woche 1');
      const lineId = (await owner.get(lines))[0].id;
      return {
        // Eine EINZELNE Linie über /api/book-puzzles/{id} bzw. /puzzles/book/{id} ist bewusst ohne Buch-Gate
        // (Teilen-Links, docs/api/book-puzzles.md) und wird hier deshalb nicht als gesperrt verlangt.
        reads: [api, lines, api + '/puzzles', api + '/chapters', api + '/pgn'],
        writes: [
          { method: 'PUT', path: api + '/chapters/rename', body: { chapter: 'Woche 1', newName: 'Fremder Eingriff' } },
          { method: 'POST', path: api + '/lines', body: { chapter: 'Fremd', text: '8/8/8/4k3/8/8/4P3/4K3 w - - 0 1 Weiß am Zug' } },
          { method: 'PUT', path: api + '/calculation', body: { isCalculation: true } },
          { method: 'DELETE', path: api + '/lines/' + lineId },
          { method: 'DELETE', path: api },
        ],
        pages: [
          { url: '/courses/' + bookId, denied: 'Kurse konnten nicht geladen werden' },
          { url: '/courses/' + bookId + '/browse', denied: 'Kurs konnte nicht geladen werden.' },
          { url: '/courses/' + bookId + '/random', denied: /Laden fehlgeschlagen/ },
        ],
        listUrl: '/courses',
      };
    },
  },
];
