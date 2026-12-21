// Legt Testdaten im LOKALEN Entwicklungs-Stack an: zwei Konten, Partien, ein Repertoire, Puzzles, einen kleinen Kurs.
// Wiederholbar: Vorhandenes wird erkannt und nicht doppelt angelegt.
//
//   docker compose -f compose.dev.yml --env-file .env.dev run --rm seed
//
// Der Dienst `seed` teilt sich das Netz mit der API, sie ist dort localhost:8080. Ohne Docker (Node 24):
//   ADMIN_USERNAME=… ADMIN_PASSWORD=… node tools/dev-seed/seed.mjs        (API auf http://localhost:5001)
//
// Weigert sich, wenn die Adresse nicht localhost ist oder dort eine Produktions-API antwortet.
// (tools/ui-sweep/seed*.mjs füllt dagegen die Dev-Umgebung des Maintainers für den Screenshot-Lauf.)

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COURSE, GAMES_PGN, PASSWORD, REPERTOIRE, USERS } from './data.mjs';

// Dieselben Puzzles wie im E2E-Stack; der Import überspringt bekannte Kennungen selbst.
const PUZZLES_CSV = new URL('../../src/frontend/app/e2e/fixtures/test-puzzles.csv', import.meta.url);

/** Prüft die Adresse und gibt sie ohne Pfad zurück. Nur http(s) auf den eigenen Rechner, ohne Zugangsdaten in der URL. */
export function requireLocalBase(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`Keine gültige Adresse: ${value}`); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!local || !['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw new Error(`Testdaten nur für localhost, nicht für ${url.host || value}. Abgebrochen.`);
  return url.origin;
}

/** Swagger gibt es nur außerhalb von Production (Program.cs) — auch auf localhost kann eine echte Installation laufen. */
export async function requireDevelopmentApi(base) {
  let res;
  try { res = await fetch(`${base}/swagger/index.html`, { redirect: 'error' }); }
  catch (e) { throw new Error(`Keine API unter ${base} (${e.cause?.code ?? e.message}). Läuft der Stack?`); }
  if (!res.ok || !(await res.text()).includes('id="swagger-ui"')) throw new Error(`Unter ${base} antwortet keine RookHub-API im Development-Modus. Abgebrochen.`);
}

function client(base, token) {
  const call = async (method, path, body) => {
    const form = body instanceof FormData;
    const headers = { ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && !form && { 'content-type': 'application/json' }) };
    const send = () => fetch(base + path, { method, headers, redirect: 'error', body: body === undefined || form ? body : JSON.stringify(body) });
    let res = await send();
    if (res.status === 429) {
      console.log('  Rate-Limit erreicht, eine Minute warten …');
      await new Promise(r => setTimeout(r, 61_000));
      res = await send();
    }
    const text = await res.text();
    if (!res.ok) throw Object.assign(new Error(`${method} ${path}: HTTP ${res.status} ${text.slice(0, 200)}`), { status: res.status });
    return text ? JSON.parse(text) : null;
  };
  return { get: p => call('GET', p), post: (p, b) => call('POST', p, b), put: (p, b) => call('PUT', p, b) };
}

const login = (base, username, password) => client(base).post('/api/auth/login', { username, password });
const upload = (field, text, name) => {
  const fd = new FormData();
  fd.append(field, new Blob([text]), name);
  return fd;
};

export async function seed(base, adminName, adminPassword) {
  const admin = await login(base, adminName, adminPassword).catch(e => {
    if (e.status !== 401) throw e;
    throw new Error(`Der Admin „${adminName}“ kann sich nicht anmelden. In .env.dev ein eigenes ADMIN_PASSWORD eintragen (mit dem `
      + 'Platzhalter wird kein Admin angelegt), den Stack mit „up -d“ neu starten und dann noch einmal.');
  });
  const A = client(base, admin.token);
  const step = async (name, fn) => console.log(`✓ ${name}: ${await fn()}`);

  const users = [];
  await step('Konten', async () => {
    let created = 0;
    for (const username of USERS) {
      let session = await login(base, username, PASSWORD).catch(e => { if (e.status !== 401) throw e; });
      if (!session) { session = await client(base).post('/api/auth/register', { username, password: PASSWORD }); created++; }
      users.push({ ...session, api: client(base, session.token) });
    }
    return `${USERS.join(', ')} (${created} neu)`;
  });
  const [anna, bernd] = users;

  await step('Puzzles', async () => {
    const res = await A.post('/api/admin/puzzles/import', upload('file', fs.readFileSync(PUZZLES_CSV), 'puzzles.csv'));
    if (res.rejectedInvalidMoves) throw new Error(`${res.rejectedInvalidMoves} Puzzles abgelehnt`);
    return `${res.imported} neu`;
  });

  let bookId;
  await step('Kurs', async () => {
    const book = (await A.get('/api/admin/books')).find(b => b.fileName === COURSE.fileName);
    bookId = book?.id;
    if (!book) {
      const res = await A.post('/api/admin/books/import', upload('files', COURSE.pgn, COURSE.fileName));
      if (res.totalInvalid) throw new Error(`${res.totalInvalid} Linien abgelehnt`);
      bookId = res.books[0].bookId;
    }
    // Auch bei vorhandenem Kurs: ein abgebrochener Lauf soll sich beim nächsten Mal vervollständigen.
    await A.put(`/api/admin/books/${bookId}`, { displayName: COURSE.displayName, forDaily: true });
    const everyone = (await A.get('/api/admin/groups')).find(g => g.isEveryone);
    await A.put(`/api/admin/books/${bookId}/groups`, { groupIds: [...new Set([...(book?.accessGroupIds ?? []), everyone.id])] });
    return `„${COURSE.displayName}“, für alle Konten sichtbar (${book ? 'schon da' : 'neu'})`;
  });

  await step('Partien', async () => {
    const res = await anna.api.post('/api/games/import', { pgn: GAMES_PGN });
    if (res.failed?.length) throw new Error(`abgelehnt: ${JSON.stringify(res.failed)}`);
    return `${res.imported} neu, ${res.duplicates} schon da`;
  });

  await step('Repertoire', async () => {
    let rep = (await anna.api.get('/api/repertoires')).find(r => r.name === REPERTOIRE.name);
    const files = rep ? (await anna.api.get(`/api/repertoires/${rep.id}`)).files : [];
    rep ??= await anna.api.post('/api/repertoires', { name: REPERTOIRE.name, description: '', isPublic: false, kind: 'Opening' });
    if (!files?.length) await anna.api.post(`/api/repertoires/${rep.id}/files`, upload('file', REPERTOIRE.pgn, 'italienisch.pgn'));
    return `„${REPERTOIRE.name}“ (${files?.length ? 'schon da' : 'neu'})`;
  });

  await step('Puzzle-Versuche', async () => {
    const { totalAttempts } = await anna.api.get('/api/puzzles/stats');
    if (totalAttempts > 0) return 'schon da';
    for (let i = 0; i < 6; i++) {
      const puzzle = await anna.api.get('/api/puzzles/random');
      await anna.api.post(`/api/puzzles/${puzzle.id}/attempt`, { solved: i % 3 !== 2, timeSpentSeconds: 20 + 5 * i });
    }
    return '6 neu';
  });

  await step('Kurs angefangen', async () => {
    const course = (await anna.api.get('/api/courses')).find(c => c.bookId === bookId);
    if (course.solvedCount > 0) return 'schon da';
    for (const p of (await anna.api.get(`/api/courses/${bookId}/puzzles`)).slice(0, 2))
      await anna.api.post(`/api/courses/${bookId}/results`, { bookPuzzleId: p.id, solved: true, mode: 'sequential', timeSeconds: 30 });
    return '2 Linien gelöst';
  });

  await step('Freundschaft', async () => {
    const friends = await anna.api.get('/api/friends');
    if (friends.some(f => f.username === bernd.username)) return 'schon da';
    const pending = async () => (await bernd.api.get('/api/friends/requests')).find(r => r.requesterUsername === anna.username);
    if (!await pending()) await anna.api.post(`/api/friends/request/${bernd.userId}`, {});
    await bernd.api.post(`/api/friends/accept/${(await pending()).friendshipId}`, {});
    return `${anna.username} und ${bernd.username}`;
  });

  console.log(`\nFertig. Anmelden als ${USERS.join(' oder ')}, Passwort: ${PASSWORD}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const base = requireLocalBase(process.env.ROOKHUB_API ?? 'http://localhost:5001');
    await requireDevelopmentApi(base);
    await seed(base, process.env.ADMIN_USERNAME ?? 'admin', process.env.ADMIN_PASSWORD ?? '');
  } catch (e) {
    console.error(`✗ ${e.message}`);
    process.exitCode = 1;
  }
}
