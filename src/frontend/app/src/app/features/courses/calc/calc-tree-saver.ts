import { Observable, Subscription, finalize } from 'rxjs';
import { newAnonSessionId } from '../../../core/anon-session';
import { CalcLeaveCopies, KeepaliveBudget, jsonBytes } from './calc-leave';
import { CalcTree, isEmpty, serializeTree } from './calc-tree.util';
import { CalcBackend, CalcPosition } from './calculation.service';
import { KeyedSingleFlightQueue, SingleFlight } from './keyed-single-flight-queue';

/** Takt des Autosave — austauschbar für Specs; greift erst beim Aufruf auf die globalen Funktionen zu. */
export interface CalcSaveClock {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const SYSTEM_SAVE_CLOCK: CalcSaveClock = {
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface CalcTreeSaverOptions {
  /** Server oder Gerätespeicher (wechselt nicht während der Sitzung, wird aber erst beim Senden gefragt). */
  backend: () => Pick<CalcBackend, 'saveTree' | 'deleteTree'>;
  /** Die angezeigte Stellung (BookPuzzleId) oder null. */
  currentId: () => number | null;
  /** Der Baum der angezeigten Stellung. */
  tree: () => CalcTree;
  /** Sprunglisten-Zeile als bearbeitet/unbearbeitet markieren. */
  markDone: (bookPuzzleId: number, done: boolean) => void;
  onSaved: () => void;
  onFailed: () => void;
  clock?: CalcSaveClock;
  /** Vorrat für Anfragen, die das Entladen überleben (geteilt mit den Bewertungen); fehlt er, sendet {@link CalcTreeSaver.leave} normal. */
  budget?: KeepaliveBudget;
  /** Gerätekopien des Kontos; `null` = keine (Gast: der Gerätespeicher IST schon das Ziel). */
  copies?: () => CalcLeaveCopies | null;
}

/**
 * Speichern des Analysebaums im Kalkulations-Modus (Zerlegung Z20, aus `CalculationComponent`): entprellter Autosave,
 * Speicherstand der angezeigten Stellung (`saving`/`savedAt`) und die Sende-Warteschlange je Stellung.
 */
export class CalcTreeSaver {
  static readonly AUTOSAVE_MS = 1200;

  saving = false;
  private lastSaved: Date | null = null;
  private dirty = false;
  private hadStoredTree = false;
  private timer: unknown;
  private readonly clock: CalcSaveClock;

  /** Noch nicht bestätigte Speicherungen JE STELLUNG (BookPuzzleId → serialisierter Baum, `null` =
   *  löschen). Der Snapshot muss an der Stellung hängen, zu der er gehört: der Baum ist nach
   *  einem Stellungswechsel schon ersetzt, ein gescheiterter Save wäre sonst unwiederbringlich weg.
   *  Je Stellung immer nur EINE Anfrage unterwegs: der Server-Upsert ist ein reines „last write wins"
   *  ohne Versions-Token, zwei parallele Saves derselben Stellung könnten in umgekehrter Reihenfolge
   *  ankommen (Autosave alle 1,2 s, eine langsame Verbindung genügt) — siehe {@link KeyedSingleFlightQueue}. */
  private readonly outbox = new KeyedSingleFlightQueue<number, string | null>(flight =>
    flight.value === null ? this.sendDelete(flight) : this.sendSave(flight, flight.value));

  /** Schreibvorgänge je Stellung, auf denen der Server stehen KANN: der zuletzt bestätigte plus alles seither Gesendete. */
  private readonly known = new Map<number, (string | null)[]>();
  /** Selbst geschriebene bzw. übernommene Gerätekopien (Stellung → Kennung). */
  private readonly owned = new Map<number, string>();
  /** Stellungen, bei denen {@link leave} einen ÄLTEREN Stand unterwegs überholt hat (käme er später an, gewänne er). */
  private readonly overtaken = new Set<number>();
  private stamps = 0;
  /** Belegter Platz des gerade losgehenden Versands (von {@link leave} an den Versand). */
  private release: (() => void) | null = null;

  constructor(private readonly options: CalcTreeSaverOptions) {
    this.clock = options.clock ?? SYSTEM_SAVE_CLOCK;
  }

  /** Hat die angezeigte Stellung etwas, das der Server noch nicht bestätigt hat? */
  get pending(): boolean {
    const id = this.options.currentId();
    return this.dirty || (id != null && this.isOpen(id));
  }

  /** Zeitpunkt der letzten Speicherung — `null`, solange noch etwas offen ist (dann ist „Gespeichert" falsch). */
  get savedAt(): Date | null { return this.pending ? null : this.lastSaved; }

  /**
   * Geladene Stellung übernehmen; Antwort ist der Baum, der angezeigt werden soll. Das ist der des Servers — außer es gibt
   * einen jüngeren eigenen: noch offen in der Warteschlange oder beim letzten Verlassen nicht mehr angekommen.
   */
  open(pos: CalcPosition): string | null {
    this.reset(pos);
    if (this.outbox.isStopped) return pos.treeJson;
    if (!this.isOpen(pos.id) && !this.adopt(pos)) return pos.treeJson;
    const open = this.openValue(pos.id) ?? null;
    this.outbox.flush();
    return open;
  }

  /** Gerätekopien der ÜBRIGEN Stellungen nachreichen (`load` holt den Server-Stand zum Vergleich; ohne Antwort bleibt die Kopie). */
  recoverOthers(bookPuzzleIds: readonly number[], load: (bookPuzzleId: number) => Observable<CalcPosition>): void {
    if (this.outbox.isStopped) return;
    const wanted = new Set(bookPuzzleIds);
    for (const id of this.options.copies?.()?.ids() ?? []) {
      if (!wanted.has(id) || this.isCurrent(id) || this.isOpen(id)) continue;
      load(id).subscribe({
        next: pos => {
          // Inzwischen selbst geöffnet, oder die Antwort gehört schon einem anderen Konto.
          if (this.outbox.isStopped || this.isCurrent(id) || this.isOpen(id)) return;
          if (this.adopt(pos)) this.outbox.flush();
        },
        error: () => { /* Kopie bleibt liegen, nächster Besuch */ },
      });
    }
  }

  /** Neue Stellung angezeigt. Ein noch laufender Save gehört zur ALTEN — sein Spinner darf hier nicht weiterlaufen. */
  reset(pos: CalcPosition): void {
    this.hadStoredTree = !!pos.treeJson;
    this.dirty = false;
    this.saving = false;
    this.lastSaved = pos.treeUpdatedAt ? new Date(pos.treeUpdatedAt) : null;
    if (!this.isOpen(pos.id)) this.known.set(pos.id, [pos.treeWriteId ?? null]);
  }

  /** Der Baum hat sich geändert: in {@link AUTOSAVE_MS} speichern (jede weitere Änderung schiebt das hinaus). */
  markDirty(): void {
    if (this.outbox.isStopped) return;
    this.dirty = true;
    this.cancelAutosave();
    this.timer = this.clock.setTimeout(() => { this.timer = undefined; this.flush(); }, CalcTreeSaver.AUTOSAVE_MS);
  }

  cancelAutosave(): void {
    if (this.timer) { this.clock.clearTimeout(this.timer); this.timer = undefined; }
  }

  /** Speichert sofort (Autosave-Timer, Stellungswechsel, Verlassen der Seite) — und schickt alles Offene. */
  flush(): void {
    this.stage();
    // Alles Offene rausschicken — auch Stände von Stellungen, die inzwischen verlassen wurden.
    this.outbox.flush();
  }

  /**
   * Seite wird verlassen (`pagehide`): alles Unbestätigte so senden, dass es das Entladen überlebt, und je Stellung eine
   * Gerätekopie ablegen. Sie fängt auf, was nicht ankommt: Baum zu groß für `keepalive`, offline, oder ein älterer Stand,
   * der noch unterwegs war und danach ankommt. Weg ist sie nach dem bestätigten Speichern bzw. nach dem Vergleich beim
   * nächsten Laden. Lebt die Seite weiter (Handy, bfcache), laufen Antworten und Warteschlange wie gewohnt.
   */
  leave(): void {
    if (this.outbox.isStopped) return;
    this.cancelAutosave();
    this.stage();
    for (const id of this.outbox.openKeys()) {
      const flying = this.outbox.flying(id);
      const value = this.openValue(id) as string | null;
      this.keepCopy(id, value);
      if (flying?.leaving && flying.value === value) continue;
      const release = this.options.budget?.reserve(value === null ? 0 : jsonBytes({ treeJson: value }));
      if (!release) continue;
      if (flying && flying.value !== value) this.overtaken.add(id);
      this.release = release;
      this.outbox.overtake(id, value);
    }
    this.outbox.flush();   // zu Großes: normaler Weg, falls die Seite weiterlebt
  }

  /**
   * Im Tab gilt ein anderes Konto (Anmeldung oder Impersonation in einem anderen Tab, Abmelden, Ablauf): jede weitere
   * Anfrage trüge dessen Token. Offenes bleibt als Gerätekopie des bisherigen Kontos liegen; ab hier wird weder
   * gesendet noch eine Kopie übernommen. Endgültig — die Seite wird danach neu geladen.
   */
  stop(): void {
    if (this.outbox.isStopped) return;
    this.cancelAutosave();
    this.stage();
    for (const id of this.outbox.openKeys()) this.keepCopy(id, this.openValue(id) as string | null);
    this.outbox.stop();
  }

  /** Den geänderten Baum der angezeigten Stellung in die Warteschlange legen (noch nicht senden). */
  private stage(): void {
    const bookPuzzleId = this.options.currentId();
    if (this.dirty && bookPuzzleId != null) {
      this.dirty = false;
      const tree = this.options.tree();
      // Leerer Baum: gespeicherten Stand verwerfen (nicht „{}" ablegen).
      if (isEmpty(tree)) {
        this.options.markDone(bookPuzzleId, false);
        // Läuft noch ein Save dieser Stellung (z. B. der erste, langsame), die Löschung hinterherschicken (F1-002):
        // bei Erfolg schickt die Warteschlange das wartende null gleich nach, bei Fehlschlag lässt keepUnlessNewer
        // die Löschung stehen statt den alten Baum wieder einzureihen.
        if (this.hadStoredTree || this.outbox.isInFlight(bookPuzzleId)) {
          this.hadStoredTree = false;
          this.outbox.set(bookPuzzleId, null);
        }
        // Sonst nur einen noch offenen Stand entwerten: ohne das würde ein zuvor
        // fehlgeschlagener Save (Eintrag liegt noch in der Outbox) den gerade bewusst
        // GELEERTEN Baum beim nächsten Senden doch wieder hochschreiben.
        else { this.outbox.delete(bookPuzzleId); this.dropCopy(bookPuzzleId); }
      } else {
        this.outbox.set(bookPuzzleId, serializeTree(tree));
      }
    }
  }

  private isOpen(bookPuzzleId: number): boolean {
    return this.outbox.has(bookPuzzleId) || this.outbox.isInFlight(bookPuzzleId);
  }

  /** Jüngster unbestätigter Stand (`undefined` = nichts offen). */
  private openValue(bookPuzzleId: number): string | null | undefined {
    return this.outbox.has(bookPuzzleId) ? this.outbox.get(bookPuzzleId) : this.outbox.flying(bookPuzzleId)?.value;
  }

  private keepCopy(bookPuzzleId: number, tree: string | null): void {
    const stamp = `${Date.now()}.${++this.stamps}.${Math.random().toString(36).slice(2)}`;
    const known = this.known.get(bookPuzzleId) ?? [];
    if (this.options.copies?.()?.write(bookPuzzleId, { tree, known, stamp })) this.owned.set(bookPuzzleId, stamp);
  }

  /** Eigene Kopie wegräumen — eine inzwischen von einem anderen Tab geschriebene bleibt liegen. */
  private dropCopy(bookPuzzleId: number): void {
    const stamp = this.owned.get(bookPuzzleId);
    if (stamp === undefined) return;
    this.owned.delete(bookPuzzleId);
    const copies = this.options.copies?.();
    if (copies?.read(bookPuzzleId)?.stamp === stamp) copies.remove(bookPuzzleId);
  }

  /**
   * Gerätekopie gegen den Server-Stand halten und nur einreihen, wenn der Server noch auf einem Stand VOR ihr steht.
   * Verglichen wird die Kennung des letzten Schreibvorgangs. Der Inhalt reicht nicht: kam die Kopie an und wurde der Baum
   * danach anderswo gelöscht, sieht er wieder aus wie vorher. Die Zeit auch nicht (`updatedAt` springt bei Bewertungen).
   */
  private adopt(pos: CalcPosition): boolean {
    const bookPuzzleId = pos.id;
    const copies = this.options.copies?.();
    const copy = copies?.read(bookPuzzleId);
    if (!copies || !copy) return false;
    // Angekommen — oder seither wurde anderswo gespeichert bzw. gelöscht: der neuere Stand gewinnt.
    if ((pos.treeJson || null) === copy.tree || !copy.known.includes(pos.treeWriteId ?? null)) {
      copies.remove(bookPuzzleId);
      return false;
    }
    this.known.set(bookPuzzleId, copy.known);
    this.owned.set(bookPuzzleId, copy.stamp);
    this.outbox.set(bookPuzzleId, copy.tree);
    if (copy.tree === null) this.options.markDone(bookPuzzleId, false);   // die Buchliste kennt nur den Server-Stand
    return true;
  }

  /** Kennung für diesen Versand vergeben und merken: ab jetzt KANN der Server darauf stehen. */
  private noteSent(flight: SingleFlight<number, string | null>): string {
    const writeId = newAnonSessionId();
    this.known.set(flight.key, [...(this.known.get(flight.key) ?? []), writeId]);
    return writeId;
  }

  /** Bestätigt: Kopie weg — außer ein jüngerer Stand wartet noch oder ein überholter älterer könnte noch eintreffen. */
  private acknowledge(flight: SingleFlight<number, string | null>, writeId: string): void {
    const id = flight.key;
    // Dann entscheidet der nächste Speichervorgang bzw. der Vergleich beim nächsten Laden.
    if (this.overtaken.delete(id)) return;
    // Löschen ohne Zeile am Server hinterlässt keine Kennung: die früheren bleiben dann gültig.
    if (flight.value !== null) this.known.set(id, [writeId]);
    if (!this.outbox.has(id)) this.dropCopy(id);
  }

  private takeRelease(): () => void {
    const release = this.release;
    this.release = null;
    return () => release?.();
  }

  /** GENAU diesen Stand nach einem Fehlschlag erneut einreihen — aber nur, wenn er noch der jüngste ist: weder ein
   *  inzwischen aufgelaufener neuerer Stand in der Outbox noch ein bereits gesendeter (die Warteschlange prüft das). */
  private static keepUnlessNewer(json: string | null): (waiting: string | null | undefined) => string | null | undefined {
    return waiting => (waiting === undefined ? json : undefined);
  }

  private sendSave(flight: SingleFlight<number, string | null>, json: string): Subscription {
    const bookPuzzleId = flight.key;
    const writeId = this.noteSent(flight);
    if (this.isCurrent(bookPuzzleId)) this.saving = true;
    return this.options.backend().saveTree(bookPuzzleId, json, { leaving: flight.leaving, writeId }).pipe(finalize(this.takeRelease())).subscribe({
      next: res => {
        this.acknowledge(flight, writeId);
        this.options.onSaved();
        // Inzwischen geleert (wartende Löschung): der Stand ist schon überholt — nicht als bearbeitet markieren.
        const deletionWaiting = this.outbox.has(bookPuzzleId) && this.outbox.get(bookPuzzleId) === null;
        if (this.isCurrent(bookPuzzleId)) {
          this.saving = false;
          if (!deletionWaiting) this.hadStoredTree = true;
          this.lastSaved = new Date(res.updatedAt);
        }
        if (!deletionWaiting) this.options.markDone(bookPuzzleId, true);
        this.outbox.succeeded(flight);
      },
      error: () => {
        if (this.isCurrent(bookPuzzleId)) this.saving = false;
        this.outbox.failed(flight, CalcTreeSaver.keepUnlessNewer(json));
        this.options.onFailed();
      },
    });
  }

  private sendDelete(flight: SingleFlight<number, string | null>): Subscription {
    const bookPuzzleId = flight.key;
    const writeId = this.noteSent(flight);
    if (this.isCurrent(bookPuzzleId)) this.saving = false;   // ein überholter Save meldet sich nicht mehr
    return this.options.backend().deleteTree(bookPuzzleId, { leaving: flight.leaving, writeId }).pipe(finalize(this.takeRelease())).subscribe({
      next: () => {
        this.acknowledge(flight, writeId);
        if (this.isCurrent(bookPuzzleId)) this.lastSaved = null;
        this.outbox.succeeded(flight);
      },
      error: () => {
        this.outbox.failed(flight, CalcTreeSaver.keepUnlessNewer(null));
        this.options.onFailed();
      },
    });
  }

  /** Gehört die Antwort noch zur angezeigten Stellung? Sonst dürfen `saving`/`savedAt` nicht angefasst
   *  werden — eine spät eintreffende Antwort der ALTEN Stellung schriebe sonst in die neue Ansicht. */
  private isCurrent(bookPuzzleId: number): boolean {
    return this.options.currentId() === bookPuzzleId;
  }
}
