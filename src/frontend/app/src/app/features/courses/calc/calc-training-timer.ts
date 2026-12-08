import { localStore, readJson, writeJson } from '../../../core/local-json-store';
import { formatSecondsClock } from '../../../shared/clock-format.util';

/** Takt der Kapitel-Uhr — austauschbar, damit Specs ohne echte Zeit auskommen. */
export interface CalcTimerClock {
  setInterval(tick: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

/** Die echte Uhr; greift erst beim Aufruf auf die globalen Funktionen zu (jasmine.clock() bleibt wirksam). */
export const SYSTEM_TIMER_CLOCK: CalcTimerClock = {
  setInterval: (tick, ms) => setInterval(tick, ms),
  clearInterval: handle => clearInterval(handle as ReturnType<typeof setInterval>),
};

export interface CalcTrainingTimerOptions {
  /** Schlüssel im localStorage (`rookhub_calc_timer_<bookId>`); erst beim Lesen/Schreiben abgefragt. */
  storageKey: () => string;
  /** Angemeldete Nutzer-Id oder null (anonym) — wem der geladene Stand gehört. */
  userId: () => number | null;
  /** Der Schreibversuch ist gerade (erstmals nach Erfolg) gescheitert. */
  onPersistFailed: () => void;
  clock?: CalcTimerClock;
  /** Angemeldet (1.020.1): Kapitelzeiten ins Konto — beim Stellungs- und Kapitelwechsel, beim Anhalten und Verlassen. Fehlt (anonym), bleibt die Zeit am Gerät. */
  remoteSave?: (times: Record<string, number>) => void;
}

/**
 * Kapitel-Uhr des Kalkulations-Modus (Zerlegung Z20, aus `CalculationComponent`): kumuliert die Rechenzeit JE
 * KAPITEL (nicht je Stellung). Beim Stellungswechsel innerhalb desselben Kapitels läuft derselbe Zähler weiter, beim
 * Kapitelwechsel wird der Topf des neuen Kapitels geladen. Die AKKUMULIERTE Zeit liegt je Gerät im localStorage (Map
 * Kapitelname→Sekunden) — bewusst ohne Server-Anteil: ein Trainingswerkzeug, kein Wertungsbestandteil.
 *
 * Der LAUFZUSTAND lebt nur hier im Speicher und wird nirgends persistiert: ein Zustand, der ein Neuladen überlebt,
 * fängt sich irgendwann eine vergessene Stunde ein.
 */
export class CalcTrainingTimer {
  running = false;
  seconds = 0;
  /** Kapitel-Schlüssel des laufenden Zählers ('' = „ohne Kapitel"); null = noch nicht geladen. */
  private chapterKey: string | null = null;
  /** Ist der LETZTE Schreibversuch gescheitert? Gemeldet wird nur der Übergang in den Fehlschlag. */
  private persistFailed = false;
  /** Wessen Speicherstand in {@link seconds} steht (Nutzer-Id beim Laden des Topfs, null = anonym). */
  private owner: number | null = null;
  private handle: unknown;
  private readonly clock: CalcTimerClock;
  /** Zuletzt ins Konto geschickter Stand je Kapitel. */
  private uploaded: Record<string, number> = {};
  /** Davon an der offenen Stellung gezählt, noch verwerfbar ({@link discardLap}). Geht erst mit {@link endLap} ins Konto:
   *  der Server behält je Kapitel den höheren Wert, Verworfenes käme von dort zurück. */
  private lap = 0;

  constructor(private readonly options: CalcTrainingTimerOptions) {
    this.clock = options.clock ?? SYSTEM_TIMER_CLOCK;
  }

  /** Ist ein Kapitel-Topf geladen? Ohne ihn speichert {@link persist} nichts. */
  get hasChapter(): boolean { return this.chapterKey !== null; }

  /** Angezeigte kumulierte Kapitel-Zeit (m:ss bzw. h:mm:ss). */
  get display(): string { return formatSecondsClock(this.seconds); }

  /** Ab jetzt zählen; jede Sekunde wird persistiert (übersteht Tab-Schließen/Navigieren ohne eigenen Flush-Pfad). */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.handle = this.clock.setInterval(() => {
      this.seconds++;
      this.lap++;
      this.persist();
    }, 1000);
  }

  /** Anhalten und den Stand sichern. */
  stop(): void {
    if (!this.running) return;
    this.running = false;
    if (this.handle !== undefined) { this.clock.clearInterval(this.handle); this.handle = undefined; }
    this.persist();
    this.endLap();
  }

  /** Offene Stellung abgerechnet (Wechsel, Anhalten, Seite verlassen): ihre Zeit steht fest und darf ins Konto. */
  endLap(): void {
    this.lap = 0;
    this.flushRemote();
  }

  /** Zeit an der offenen Stellung verwerfen; die übrige Kapitelzeit bleibt. */
  discardLap(): void {
    this.seconds = Math.max(0, this.seconds - this.lap);
    this.lap = 0;
    this.persist();
  }

  /** Von Hand nachgetragene Kapitelzeit übernehmen und sichern. */
  setSeconds(seconds: number): void {
    this.seconds = seconds;
    this.persist();
    this.endLap();
  }

  /**
   * Stand aus dem Konto einarbeiten: je Kapitel der höhere Wert (am Gerät und im laufenden Zähler). Was das Gerät höher
   * hat, geht gleich hinauf — so landet auch die Zeit von vor 1.020.1 im Konto.
   */
  mergeRemote(server: Record<string, number> | null | undefined): void {
    if (this.options.userId() !== this.owner && this.chapterKey !== null) return;
    const remote = server && typeof server === 'object' ? server : {};
    const store = this.readStore();
    let changed = false;
    for (const [k, v] of Object.entries(remote)) {
      if (typeof v === 'number' && v > (store[k] ?? 0)) { store[k] = v; changed = true; }
    }
    this.uploaded = { ...remote };
    if (changed) writeJson(localStore(), this.options.storageKey(), store);
    if (this.chapterKey !== null && (store[this.chapterKey] ?? 0) > this.seconds) this.seconds = store[this.chapterKey];
    this.flushRemote();
  }

  /** Kapitelzeiten, die höher sind als zuletzt ins Konto geschickt, hinaufschicken. */
  flushRemote(): void {
    const save = this.options.remoteSave;
    if (!save || this.options.userId() === null || this.options.userId() !== this.owner) return;
    const store = this.readStore();
    if (this.chapterKey !== null && this.lap > 0) store[this.chapterKey] = Math.max(0, (store[this.chapterKey] ?? 0) - this.lap);
    const changes: Record<string, number> = {};
    for (const [k, v] of Object.entries(store)) if (v > (this.uploaded[k] ?? 0)) changes[k] = v;
    if (!Object.keys(changes).length) return;
    this.uploaded = { ...this.uploaded, ...changes };
    save(changes);
  }

  /**
   * Beim Stellungswechsel den Topf des Kapitels nachziehen: gleiches Kapitel → weiterzählen (die Zeit AKKUMULIERT über
   * mehrere Durchgänge), anderes Kapitel → alten Stand sichern und den des neuen Kapitels laden.
   */
  syncChapter(chapter: string | null): void {
    const key = chapter ?? '';
    if (key === this.chapterKey) return;
    if (this.chapterKey !== null) { this.persist(); this.endLap(); }
    this.chapterKey = key;
    // Besitzer VOR dem Lesen festhalten: die Abfrage kann einen Sitzungsablauf auslösen, der den
    // Speicher räumt — gelesen wird dann schon der geräumte Stand.
    this.owner = this.options.userId();
    this.seconds = this.readStore()[key] ?? 0;
  }

  /**
   * Speicher voll/gesperrt wird GEMELDET ({@link CalcTrainingTimerOptions.onPersistFailed}) statt still verschluckt —
   * aber nur der ÜBERGANG in den Fehlschlag: die Uhr schreibt jede Sekunde, eine weggeklickte Warnung stünde sonst
   * sekündlich wieder da.
   *
   * Die Zeit gehört dem, aus dessen Speicherstand sie geladen wurde. Abmelden auf offener Seite räumt den Speicher und
   * navigiert ERST DANACH — ein späteres Stoppen schrieb sonst die Kapitelzeit des Vorgängers zurück, und der nächste
   * Nutzer am Gerät zählte darauf weiter. Ebenso Sekundentakt nach Sitzungsablauf und Ab-/Ummelden in einem anderen Tab.
   * Die eigene Zeit geht damit beim Abmelden verloren — gewollt (F3-019).
   */
  persist(): void {
    if (this.chapterKey === null) return;
    if (this.options.userId() !== this.owner) return;
    const store = this.readStore();
    store[this.chapterKey] = this.seconds;
    const ok = writeJson(localStore(), this.options.storageKey(), store);
    if (!ok && !this.persistFailed) this.options.onPersistFailed();
    this.persistFailed = !ok;
  }

  private readStore(): Record<string, number> {
    const parsed = readJson<Record<string, number>>(localStore(), this.options.storageKey());
    return parsed && typeof parsed === 'object' ? parsed : {};
  }
}
