import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable, Subject, catchError, finalize, map, of } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { localStore, readJson, readRaw, removeKey, writeJson, writeRaw } from '../../core/local-json-store';
import { registerLogoutFlush } from '../../core/logout-flush';
import { differentPosition } from './ebook-calc-position';

/** Lokaler Baum je Diagramm (Zwischenspeicher; Konto-Spur, beim Abmelden geräumt): `<Konto>.<Diagramm>`, bei Gästen `<Diagramm>`. */
export const EBOOK_CALC_PREFIX = 'rh.ebooks.calc.';
/** Je Diagramm: Gerätezeitpunkt, Buch und ob der Stand noch nicht beim Server ist. Angemeldet mit `.<Konto>` dahinter. */
export const EBOOK_CALC_META_KEY = 'rh.ebooks.calc.meta';
/** Hochladen gesammelt nach dieser Pause (jeder Zug speichert). */
export const EBOOK_CALC_DEBOUNCE_MS = 1500;

interface Meta {
  at: number;
  ebookId: number;
  dirty?: boolean;
  /** `at` des Kontostands, auf dem der lokale Stand aufbaut; 0 = das Konto hatte keinen, −1 = unbekannt. */
  base?: number;
  /** Bäume zu früheren Stellungen des Diagramms, die das Konto noch nicht bestätigt hat. */
  previous?: string[];
}
/** Ein Stand auf diesem Gerät; ohne `meta` stammt er von einem Gast. */
interface Entry { tree: string; meta?: Meta; }
interface ServerCalc { tree: string; at: number; previous?: string[]; }
/** `merged`: der gültige Stand ist nicht der geschickte; `rejected`: nicht gespeichert (beide zusammen zu groß). */
interface SavedCalc { at: number; tree?: string | null; merged?: boolean; rejected?: boolean; previous?: string[]; }
interface BulkItem { diagramId: number; tree: string; at: number; base: number; previous?: string[]; }

const UNKNOWN = -1;
const BULK_SIZE = 50;
/** So viele frühere Bäume nimmt der Server je Anfrage. */
const MAX_PREVIOUS = 8;

/**
 * Eigene Kalkulation am E-Book-Diagramm im Konto (1.019.0). Vorher nur im localStorage — der ist eine Konto-Spur und wird
 * beim Abmelden, beim Ablauf und beim Hub-Wechsel geräumt: die Analyse war weg.
 *
 * - Jede Änderung geht lokal sofort und zum Server gesammelt ({@link EBOOK_CALC_DEBOUNCE_MS}). Mit geht, auf welchem
 *   Kontostand sie aufbaut (`base`): hat inzwischen ein anderes Gerät gespeichert, führt der Server beide zusammen, und
 *   das offene Brett bekommt das Ergebnis über {@link replaced$}.
 * - Kein Kontostand und „Laden gescheitert/noch unterwegs“ sind zweierlei: gespeichert wird erst, wenn das Laden für
 *   dieses Diagramm einmal gelungen ist; bis dahin steht es in {@link unsynced}.
 * - Beim Öffnen gilt der Kontostand, außer das Gerät hat Ungesichertes.
 * - Ungesicherte Stände gehen vor dem Abmelden mit dem Token der endenden Sitzung hoch (`core/logout-flush.ts`) und
 *   beim nächsten Start dieses Dienstes, falls das Netz fehlte.
 * - Jedes Konto hat am Gerät seine eigenen Stände („Als Nutzer einsteigen“ räumt den Speicher nicht). Stände ohne Konto
 *   (Gast) übernimmt, wer sich danach anmeldet — nicht, wer nur eingestiegen ist.
 * - Ist der Gerätespeicher voll, hält {@link memory} den Stand bis zum Neuladen; gespeichert bleibt am Gerät das letzte
 *   zusammengehörige Paar aus Baum und Angaben, damit nie ein alter Baum als neuer Stand hochgeht.
 * - Gehört der vorhandene Baum zu einer früheren Stellung (Diagramm berichtigt), bleibt er neben dem neuen ({@link earlier}).
 * - Gäste: nur lokal.
 */
@Injectable({ providedIn: 'root' })
export class EbookCalcSyncService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  /** Diagramme, deren Kontostand in dieser Sitzung geladen wurde. */
  private readonly loaded = new Set<number>();
  /** Diagramme, deren Kontostand gerade geladen wird. */
  private readonly loading = new Set<number>();
  /** Laufender Upload je Diagramm; `true` = danach gleich noch einmal. */
  private readonly uploading = new Map<number, boolean>();
  /** Stände, für die der Gerätespeicher nicht reichte, unter ihrem Schlüssel. */
  private readonly memory = new Map<string, Entry>();
  private session = this.auth.currentUser?.userId;

  private readonly replaced = new Subject<{ diagramId: number; tree: string }>();
  /** Der gültige Stand eines Diagramms ist ein anderer als der zuletzt gespeicherte oder geladene (Zusammenführen, anderer Tab). */
  readonly replaced$ = this.replaced.asObservable();

  private readonly unsyncedIds = signal<ReadonlySet<number>>(new Set());
  /** Diagramme, bei denen Laden oder Speichern im Konto zuletzt scheiterte — ihr Stand liegt nur auf diesem Gerät. */
  readonly unsynced = this.unsyncedIds.asReadonly();

  /** Bäume zu früheren Stellungen je Diagramm, wie das Konto sie zuletzt nannte. */
  private readonly inAccount = signal<ReadonlyMap<number, readonly string[]>>(new Map());

  constructor() {
    const unregister = registerLogoutFlush(token => this.flushDirty(token));
    const onStorage = (e: StorageEvent) => this.otherTab(e);
    window.addEventListener('storage', onStorage);
    inject(DestroyRef).onDestroy(() => {
      unregister();
      window.removeEventListener('storage', onStorage);
      this.clearTimers();
    });
    if (this.auth.isLoggedIn) this.flushDirty();
  }

  /** Der lokale Stand (roh, wie gespeichert). */
  local(diagramId: number): string | null { return this.read(diagramId)?.tree ?? null; }

  /** Bäume zu früheren Stellungen des Diagramms (roh). */
  earlier(diagramId: number): string[] {
    return [...(this.inAccount().get(diagramId) ?? []), ...(this.read(diagramId)?.meta?.previous ?? [])];
  }

  /**
   * Den Server fragen (nur angemeldet): liefert den Baum, der jetzt gelten soll und NICHT schon lokal steht — oder
   * `null` (Gast, Fehler, kein Server-Stand, lokal gleich oder ungesichert). Ein ungesicherter Gerätestand geht dabei hoch.
   */
  fetch(ebookId: number, diagramId: number): Observable<string | null> {
    if (!this.auth.isLoggedIn || !ebookId) return of(null);
    const session = this.currentSession();
    this.loading.add(diagramId);
    return this.http.get<ServerCalc | null>(`/api/ebooks/${ebookId}/diagrams/${diagramId}/calc`).pipe(
      map(server => {
        if (session !== this.currentSession()) return null;   // inzwischen ab- oder umgemeldet
        this.loaded.add(diagramId);
        this.markUnsynced(diagramId, false);
        this.setEarlier(diagramId, server?.previous);
        const local = this.read(diagramId);
        const meta = local?.meta;
        const at = server?.tree ? server.at : 0;
        if (local && ((local.tree !== server?.tree && (!meta || meta.dirty)) || meta?.previous?.length)) {
          // Nur auf diesem Gerät. Ohne Kontostand wird er der erste; sonst entscheidet der Server anhand von `base`.
          this.write(diagramId, local.tree, { ...meta, at: meta?.at ?? Date.now(), ebookId, dirty: true, base: at ? baseOf(meta) : 0 });
          this.upload(ebookId, diagramId);
          return null;
        }
        if (!server?.tree) return null;
        this.write(diagramId, server.tree, { at, ebookId, dirty: false, base: at });
        return server.tree === local?.tree ? null : server.tree;
      }),
      catchError(() => { if (session === this.currentSession()) this.markUnsynced(diagramId, true); return of(null); }),
      finalize(() => this.loading.delete(diagramId)),
    );
  }

  /** Neuer Stand: lokal sofort (`false` = Speicher voll, nur bis zum Neuladen da), angemeldet gesammelt zum Server. */
  save(ebookId: number, diagramId: number, tree: string): boolean {
    const session = this.currentSession();
    const old = this.read(diagramId);
    const meta = old?.meta;
    const previous = old && differentPosition(old.tree, tree) ? [...(meta?.previous ?? []).filter(p => p !== old.tree), old.tree] : meta?.previous;
    const online = this.auth.isLoggedIn && !!ebookId;
    const ok = this.write(diagramId, tree, !online && !meta && !previous ? undefined : {
      at: Math.max(Date.now(), (meta?.at ?? 0) + 1), ebookId, dirty: true, base: baseOf(meta), ...(previous?.length ? { previous } : {}),
    });
    if (!online) return ok;
    clearTimeout(this.timers.get(diagramId));
    this.timers.set(diagramId, setTimeout(() => { if (session === this.currentSession()) this.sync(ebookId, diagramId); }, EBOOK_CALC_DEBOUNCE_MS));
    return ok;
  }

  /** Laden bzw. Speichern noch einmal versuchen (Knopf am Brett). */
  retry(ebookId: number, diagramId: number): void { this.sync(ebookId, diagramId); }

  /** Kontostand schon bekannt → hochladen, sonst erst laden (das lädt Ungesichertes danach hoch). */
  private sync(ebookId: number, diagramId: number): void {
    if (this.auth.isLoggedIn && this.loadedNow(diagramId)) { this.upload(ebookId, diagramId); return; }
    if (this.loading.has(diagramId)) return;
    this.fetch(ebookId, diagramId).subscribe(tree => { if (tree) this.replaced.next({ diagramId, tree }); });
  }

  private upload(ebookId: number, diagramId: number): void {
    clearTimeout(this.timers.get(diagramId));
    this.timers.delete(diagramId);
    if (this.uploading.has(diagramId)) { this.uploading.set(diagramId, true); return; }
    const entry = this.read(diagramId);
    const meta = entry?.meta;
    if (!entry?.tree || !meta?.dirty) return;
    const session = this.currentSession();
    this.uploading.set(diagramId, false);
    this.http.put<SavedCalc>(`/api/ebooks/${ebookId}/diagrams/${diagramId}/calc`, { tree: entry.tree, ...sent(meta) }).pipe(
      catchError(() => of(null)),
    ).subscribe(r => {
      const again = this.uploading.get(diagramId);
      this.uploading.delete(diagramId);
      if (session !== this.currentSession()) return;
      this.markUnsynced(diagramId, !r || !!r.rejected);
      if (r) this.accept(diagramId, meta.at, r);
      if (again && r) this.upload(ebookId, diagramId);
    });
  }

  /** Antwort auf den Stand `sentAt` übernehmen. */
  private accept(diagramId: number, sentAt: number, r: SavedCalc): void {
    const now = this.read(diagramId);
    if (!now?.meta || r.rejected) return;
    this.setEarlier(diagramId, r.previous);
    if (now.meta.at !== sentAt) {
      // Inzwischen weiter geändert: bleibt ungesichert. Der neue Stand enthält den geschickten — aber nicht, was der Server dazunahm.
      if (!r.merged) this.write(diagramId, now.tree, { ...now.meta, base: r.at });
      return;
    }
    const tree = r.merged && r.tree ? r.tree : now.tree;
    this.write(diagramId, tree, { at: r.at, ebookId: now.meta.ebookId, dirty: false, base: r.at });
    if (r.merged && r.tree) this.replaced.next({ diagramId, tree });
  }

  /** Alle ungesicherten Stände auf einmal (vor dem Abmelden mit `token`, sonst mit der laufenden Sitzung). */
  flushDirty(token?: string): void {
    const items = this.diagramsHere().flatMap((diagramId): BulkItem[] => {
      const entry = this.read(diagramId);
      return entry?.tree && entry.meta?.dirty ? [{ diagramId, tree: entry.tree, ...sent(entry.meta) }] : [];
    });
    if (!items.length) return;
    this.clearTimers();
    const session = this.currentSession();
    const options = token ? { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) } : {};
    for (let i = 0; i < items.length; i += BULK_SIZE) {
      const part = items.slice(i, i + BULK_SIZE);
      this.http.post<{ items?: (SavedCalc & { diagramId: number })[] }>('/api/ebooks/calc/bulk', part, options).pipe(catchError(() => of(null))).subscribe(r => {
        if (!r?.items || token || session !== this.currentSession()) return;   // beim Abmelden räumt gleich darauf das Gerät
        for (const saved of r.items) {
          const sent = part.find(x => x.diagramId === saved.diagramId);
          if (!sent) continue;
          this.markUnsynced(saved.diagramId, !!saved.rejected);
          this.accept(saved.diagramId, sent.at, saved);
        }
      });
    }
  }

  /** Ein anderer Tab hat gespeichert: das offene Brett zieht nach, sonst überschriebe seine nächste Änderung dessen Stand. */
  private otherTab(e: StorageEvent): void {
    const prefix = this.treeKey('');
    const id = e.key?.startsWith(prefix) ? e.key.slice(prefix.length) : '';
    if (!e.key || !e.newValue || !/^\d+$/.test(id)) return;   // Angaben oder ein anderes Konto
    if (this.memory.get(e.key)?.meta?.dirty) return;            // hier liegt Ungesichertes, das nicht auf das Gerät passte
    this.memory.delete(e.key);
    this.replaced.next({ diagramId: Number(id), tree: e.newValue });
  }

  /** Konto der laufenden Sitzung (`undefined` = Gast); nach einem Wechsel beginnt der Zustand dieses Dienstes von vorn. */
  private currentSession(): number | undefined {
    const id = this.auth.isLoggedIn ? this.auth.currentUser?.userId : undefined;
    if (id !== this.session) {   // anderes Konto: nichts von vorher gilt
      this.session = id;
      this.loaded.clear();
      this.loading.clear();
      this.uploading.clear();
      this.unsyncedIds.set(new Set());
      this.inAccount.set(new Map());
      this.clearTimers();
    }
    return id;
  }

  private loadedNow(diagramId: number): boolean { this.currentSession(); return this.loaded.has(diagramId); }

  private markUnsynced(diagramId: number, on: boolean): void {
    if (this.unsyncedIds().has(diagramId) === on) return;
    const next = new Set(this.unsyncedIds());
    if (on) next.add(diagramId); else next.delete(diagramId);
    this.unsyncedIds.set(next);
  }

  private clearTimers(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  private setEarlier(diagramId: number, trees: readonly string[] | undefined): void {
    if (!trees?.length && !this.inAccount().has(diagramId)) return;
    const next = new Map(this.inAccount());
    if (trees?.length) next.set(diagramId, trees); else next.delete(diagramId);
    this.inAccount.set(next);
  }

  // ---------------------------------------------------------------- Ablage auf dem Gerät

  private treeKey(diagramId: number | '', account = this.currentSession()): string {
    return EBOOK_CALC_PREFIX + (account ? `${account}.` : '') + diagramId;
  }
  private metaKey(account = this.currentSession()): string { return EBOOK_CALC_META_KEY + (account ? `.${account}` : ''); }

  private metas(key: string): Record<number, Meta> {
    const m = readJson<Record<number, Meta>>(localStore(), key);
    return m && typeof m === 'object' && !Array.isArray(m) ? m : {};
  }

  private stored(diagramId: number, account: number | undefined): Entry | null {
    const key = this.treeKey(diagramId, account);
    const kept = this.memory.get(key);
    if (kept) return kept;
    const tree = readRaw(localStore(), key);
    return tree === null ? null : { tree, meta: this.metas(this.metaKey(account))[diagramId] };
  }

  /** Stand ohne Konto (Gast, oder von einer Fassung, die das Konto noch nicht vermerkte), den die Sitzung übernehmen darf. */
  private ownerless(diagramId: number): Entry | null {
    return this.currentSession() && !this.auth.isImpersonating ? this.stored(diagramId, NOBODY) : null;
  }

  /** Der Stand, der auf diesem Gerät gilt: der eigene, außer nur der ohne Konto hat Ungesichertes. */
  private read(diagramId: number): Entry | null {
    const own = this.stored(diagramId, this.currentSession());
    const other = this.ownerless(diagramId);
    return takesOver(own, other) ? other : own;
  }

  /** Diagramme, zu denen diese Sitzung hier Angaben hat. */
  private diagramsHere(): number[] {
    const prefix = this.treeKey('');
    const ids = [
      ...Object.keys(this.metas(this.metaKey())),
      ...(this.auth.isImpersonating ? [] : Object.keys(this.metas(this.metaKey(NOBODY)))),
      ...[...this.memory.keys()].filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length)),
    ];
    return [...new Set(ids)].filter(id => /^\d+$/.test(id)).map(Number);
  }

  /** Baum und Angaben zusammen ablegen; passt nicht beides, bleibt das alte Paar liegen, und der Stand steht nur im Arbeitsspeicher. */
  private write(diagramId: number, tree: string, meta: Meta | undefined): boolean {
    const [key, metaKey] = [this.treeKey(diagramId), this.metaKey()];
    const adopted = this.ownerless(diagramId);
    const taken = takesOver(this.stored(diagramId, this.currentSession()), adopted) || adopted?.tree === tree;
    const before = readRaw(localStore(), key);
    const ok = (before === tree || writeRaw(localStore(), key, tree))
      && (!meta || writeJson(localStore(), metaKey, { ...this.metas(metaKey), [diagramId]: meta }));
    if (ok) this.memory.delete(key);
    else {
      if (before === null) removeKey(localStore(), key); else if (before !== tree) writeRaw(localStore(), key, before);
      this.memory.set(key, { tree, meta });
    }
    if (adopted && taken && (ok || !meta?.dirty)) this.dropOwnerless(diagramId);   // steckt jetzt im eigenen Stand
    return ok;
  }

  private dropOwnerless(diagramId: number): void {
    const { [diagramId]: _, ...rest } = this.metas(this.metaKey(NOBODY));
    if (writeJson(localStore(), this.metaKey(NOBODY), rest)) removeKey(localStore(), this.treeKey(diagramId, NOBODY));
    this.memory.delete(this.treeKey(diagramId, NOBODY));
  }
}

/** „Konto“ der Stände ohne Konto (0 vergibt der Server nicht). */
const NOBODY = 0;

/** Gilt der Stand ohne Konto statt des eigenen? */
function takesOver(own: Entry | null, other: Entry | null): boolean {
  return !!other && !own?.meta?.dirty && (!own || !other.meta || !!other.meta.dirty);
}

/** Was neben dem Baum hinaufgeht. */
function sent(m: Meta): Omit<BulkItem, 'diagramId' | 'tree'> {
  return { at: m.at, base: baseOf(m), ...(m.previous?.length ? { previous: m.previous.slice(-MAX_PREVIOUS) } : {}) };
}

/** Ausgangsstand eines lokalen Stands; ältere Einträge nennen keinen: gesichert = ihr `at`, sonst unbekannt. */
function baseOf(m: Meta | undefined): number {
  return m ? m.base ?? (m.dirty ? UNKNOWN : m.at) : UNKNOWN;
}
