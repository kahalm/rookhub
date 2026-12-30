/**
 * Die PGN heruntergeladener Repertoires in IndexedDB (#76): der `localStorage` fasst rund 5 Mio. Zeichen für ALLES zusammen,
 * ein großer Kurs allein die Hälfte davon.
 *
 * Hier liegen nur die Texte, jeder unter einem eigenen Zufallsschlüssel. Welcher Text zu welchem Repertoire gehört, steht im
 * kleinen Eintrag im `localStorage` (`repertoire-offline.util.ts`); ein Text ohne Eintrag ist für die App nicht vorhanden. So
 * gelten Abmelden und Kontotrennung des Eintrags auch für den Text, und ein neuer Stand ersetzt den alten erst, wenn er liegt.
 *
 * Nichts hier wirft: `null` heißt „nicht gespeichert“ bzw. „nicht da“.
 */
const DB = 'rookhub-offline';
const STORE = 'pgn';
/** Ein Browser, der auf `open` nie antwortet, darf keine Seite aufhalten. */
const OPEN_TIMEOUT_MS = 3000;
/** Texte ohne Eintrag, die jünger sind, gehören womöglich zu einem Speichern, das gerade in einem anderen Tab läuft. */
const ORPHAN_AGE_MS = 10 * 60_000;

let db: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  return db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const fail = (e: unknown) => { clearTimeout(timer); db = null; reject(e); };
    const timer = setTimeout(() => fail(new Error('IndexedDB antwortet nicht')), OPEN_TIMEOUT_MS);
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
      req.onerror = () => fail(req.error);
      req.onsuccess = () => {
        clearTimeout(timer);
        const conn = req.result;
        const drop = () => { db = null; };
        conn.onclose = drop;
        conn.onversionchange = () => { conn.close(); drop(); };
        resolve(conn);
      };
    } catch (e) { fail(e); }
  });
}

/** Eine Transaktion; das Ergebnis gilt erst, wenn sie abgeschlossen ist. */
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const conn = await open();
  return new Promise((resolve, reject) => {
    const tx = conn.transaction(STORE, mode);
    const req = work(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

/** Text ablegen; liefert seinen Schlüssel. `null` = nicht gespeichert (Speicher voll, gesperrt, privater Modus). */
export async function putOfflinePgn(pgn: string): Promise<string | null> {
  const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  try { await run('readwrite', s => s.put(pgn, key)); return key; } catch { return null; }
}

export async function getOfflinePgn(key: string): Promise<string | null> {
  try {
    const text = await run<unknown>('readonly', s => s.get(key));
    return typeof text === 'string' ? text : null;
  } catch { return null; }
}

export async function deleteOfflinePgns(keys: readonly string[]): Promise<void> {
  if (!keys.length) return;
  try { await run('readwrite', s => { for (const k of keys) s.delete(k); }); } catch { /* bleibt liegen, bis sweep ihn findet */ }
}

/** Texte löschen, auf die kein Eintrag mehr zeigt (abgebrochenes Speichern, Tab beim Abmelden geschlossen). */
export async function sweepOfflinePgns(used: () => ReadonlySet<string>, now = Date.now()): Promise<void> {
  try {
    const keys = (await run('readonly', s => s.getAllKeys()) ?? []).map(String);
    const inUse = used();
    await deleteOfflinePgns(keys.filter(k => !inUse.has(k) && now - parseInt(k, 36) > ORPHAN_AGE_MS));
  } catch { /* beim nächsten Mal */ }
}
