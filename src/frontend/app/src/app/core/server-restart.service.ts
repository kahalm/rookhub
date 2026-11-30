import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, Injector, NgZone, computed, inject, signal } from '@angular/core';
import { APP_VERSION } from '../../environments/changelog';
import { AppUpdateService } from './app-update.service';
import { fetchServerVersion, isNewerVersion } from './app-version-check';
import { OfflineQueueService } from './offline-queue.service';

/** Status, die bei einem Deploy/Neustart vom Proxy kommen (nginx/NPM: Upstream weg; ngsw: synthetische 504). */
export const SERVER_RESTART_STATUSES: readonly number[] = [502, 503, 504];
/** Abstände der Nachfragen, solange gewartet wird (Backoff; die letzte Stufe gilt danach weiter). */
export const SERVER_RESTART_POLL_MS: readonly number[] = [3000, 3000, 4000, 5000, 6000, 8000, 10000];
/** Höchstens so lange wird gewartet — danach normaler Ladefehler mit „Erneut versuchen“. */
export const SERVER_RESTART_MAX_WAIT_MS = 5 * 60_000;
/** Kam der Server schon bei der ERSTEN Nachfrage zurück, war es wohl kein Neustart: so lange danach gilt ein weiterer
 *  „Neustart-Fehler“ als normaler Fehler (sonst Endlosschleife Warten → Neuladen → Fehler bei einem Endpunkt, der
 *  selbst ohne Rumpf 503 antwortet). */
export const SERVER_RESTART_REARM_MS = 30_000;
/** Höchstens so lange wartet die Erholung auf die Offline-Warteschlange (Woodpecker-/Lösungs-Ergebnisse). */
export const SERVER_RESTART_FLUSH_WAIT_MS = 8000;
/** Leichte, offene Nachfrage an die API — am Service Worker vorbei, ohne HTTP-Zwischenspeicher. */
export const SERVER_RESTART_PROBE_URL = '/api/menu?ngsw-bypass=1';

/**
 * Sieht der Fehler nach „Server startet gerade neu“ aus? 502/503/504 bzw. Status 0 (Verbindung abgebrochen) bei
 * laut Browser vorhandenem Netz — aber NICHT, wenn die API selbst geantwortet hat: ihre gewollten 502/503
 * (Lichess/Crawler nicht erreichbar, „nicht eingerichtet“) tragen einen JSON-Rumpf, der Proxy liefert HTML/Text.
 * Gerät offline → kein Neustart (dafür gibt es den Offline-Hinweis).
 */
export function isServerRestartError(err: unknown,
  online: boolean = typeof navigator === 'undefined' || navigator.onLine !== false): boolean {
  if (!online || !(err instanceof HttpErrorResponse)) return false;
  if (err.status !== 0 && !SERVER_RESTART_STATUSES.includes(err.status)) return false;
  const body: unknown = err.error;
  const apiBody = body !== null && typeof body === 'object' && !(typeof ProgressEvent !== 'undefined' && body instanceof ProgressEvent);
  return !apiBody;
}

/**
 * „Update wird eingespielt – der Server startet neu“ (Wunsch 30.11.: während eines Redeploys stand im Woodpecker-Löser
 * und in der Statistik „Could not load … (HTTP 502)“). EIN Zustand für alle fünf Oberflächen:
 *
 * <ol>
 *   <li>Der `connectivityInterceptor` meldet jeden endgültig (nach den Retries) gescheiterten `/api`-Aufruf mit
 *       {@link isServerRestartError} → {@link waiting} wird wahr.</li>
 *   <li>Solange fragt der Dienst im Takt {@link SERVER_RESTART_POLL_MS} `/api/menu` an (höchstens
 *       {@link SERVER_RESTART_MAX_WAIT_MS}). Antwortet der Server (oder kommt irgendein anderer `/api`-Aufruf durch),
 *       ist er zurück.</li>
 *   <li>Zurück: erst die Offline-Warteschlange senden (ein im Ausfall gemeldetes Woodpecker-Ergebnis kommt so VOR dem
 *       erneuten „nächste Aufgabe“ an), dann die Frontend-Fassung prüfen — neuer → Seite neu laden, sonst
 *       {@link recoveries} hochzählen: jede wartende `app-load-error` wiederholt dann ihren Ladevorgang.</li>
 *   <li>Zeit um → {@link waiting} falsch ohne Erholung: die Karten zeigen den normalen Fehler; weitere Fehler
 *       starten kein neues Warten, bis wieder etwas durchkommt.</li>
 * </ol>
 */
@Injectable({ providedIn: 'root' })
export class ServerRestartService {
  private readonly zone = inject(NgZone);
  // Lazy: OfflineQueueService/AppUpdateService hängen am HttpClient, dessen Kette diesen Dienst schon braucht.
  private readonly injector = inject(Injector);

  private readonly waitingSig = signal(false);
  private readonly recoveriesSig = signal(0);
  private readonly bannerHosts = signal(0);

  /** Es wird gerade auf den Server gewartet. */
  readonly waiting = this.waitingSig.asReadonly();
  /** Zählt jede Erholung nach einem Warten — wartende Karten wiederholen ihren Ladevorgang, wenn er steigt. */
  readonly recoveries = this.recoveriesSig.asReadonly();
  /** Ein globaler Hinweis (RookHub-Kopf) zeigt den Zustand — die Karten dann nur mit Laufbalken, ohne Text. */
  readonly bannerShown = computed(() => this.waitingSig() && this.bannerHosts() > 0);

  private startedAt = 0;
  private polls = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private recovering = false;
  /** Nach Ablauf der Zeit: keine neuen Wartezustände, bis wieder etwas durchkommt. */
  private gaveUp = false;
  /** Zeitpunkt einer Erholung schon bei der ersten Nachfrage (siehe {@link SERVER_RESTART_REARM_MS}). */
  private instantRecoveryAt = 0;

  /** Wer den Zustand gerade zeigt (Banner, wartende Karten) — nur dann wird nachgefragt. */
  private watchers = 0;

  /**
   * Zeigt den Zustand an (wartende Karte) — erst dann fragt der Dienst nach. Ohne Zuschauer (Hintergrund-Abruf
   * scheitert, nichts sichtbar) bleibt es beim Merken; die nächste gelungene Anfrage beendet das Warten ohnehin.
   * Rückgabe meldet ab.
   */
  watch(): () => void {
    this.watchers++;
    this.ensurePolling();
    let done = false;
    return () => { if (!done) { done = true; this.watchers--; } };
  }

  /** Globaler Hinweis (Kopfzeile) meldet sich an — Karten zeigen dann keinen eigenen Text. Rückgabe meldet ab. */
  registerBanner(): () => void {
    this.bannerHosts.update(n => n + 1);
    const unwatch = this.watch();
    let done = false;
    return () => { if (!done) { done = true; unwatch(); this.bannerHosts.update(n => n - 1); } };
  }

  /** Vom Interceptor: ein `/api`-Aufruf ist endgültig gescheitert. Startet das Warten, wenn es nach Neustart aussieht. */
  report(err: unknown): void {
    if (this.waitingSig() || this.gaveUp || !isServerRestartError(err)) return;
    if (this.instantRecoveryAt && this.now() - this.instantRecoveryAt < SERVER_RESTART_REARM_MS) return;
    this.startedAt = this.now();
    this.polls = 0;
    this.waitingSig.set(true);
    this.ensurePolling();
  }

  /** Vom Interceptor: ein `/api`-Aufruf kam durch. */
  reportSuccess(): void {
    this.gaveUp = false;
    if (this.waitingSig()) this.recover();
  }

  /** Nachfragen, falls gewartet wird, jemand zusieht und noch keine Runde geplant ist. */
  private ensurePolling(): void {
    if (!this.waitingSig() || this.watchers === 0 || this.timer !== null || this.recovering || this.polling) return;
    if (this.now() - this.startedAt >= SERVER_RESTART_MAX_WAIT_MS) { this.giveUp(); return; }
    this.schedule();
  }

  private giveUp(): void {
    this.zone.run(() => { this.gaveUp = true; this.waitingSig.set(false); });
  }

  private schedule(): void {
    const steps = SERVER_RESTART_POLL_MS;
    const delay = steps[Math.min(this.polls, steps.length - 1)];
    this.clearTimer();
    this.timer = setTimeout(() => { this.timer = null; void this.poll(); }, delay);
  }

  private polling = false;

  private async poll(): Promise<void> {
    if (!this.waitingSig() || this.recovering) return;
    this.polls++;
    this.polling = true;
    let up = false;
    try { up = await this.probe(); } finally { this.polling = false; }
    if (!this.waitingSig() || this.recovering) return;
    if (up) { this.recover(); return; }
    if (this.now() - this.startedAt >= SERVER_RESTART_MAX_WAIT_MS) { this.giveUp(); return; }
    if (this.watchers > 0) this.schedule();
  }

  private recover(): void {
    if (this.recovering) return;
    this.recovering = true;
    this.clearTimer();
    if (this.polls <= 1) this.instantRecoveryAt = this.now();
    void (async () => {
      try {
        await this.flushQueue();
        if (await this.newerFrontend()) { this.reloadPage(); return; }
      } catch { /* Erholung nie an Nebensachen scheitern lassen */ }
      this.zone.run(() => {
        this.waitingSig.set(false);
        this.recoveriesSig.update(n => n + 1);
      });
      this.recovering = false;
    })();
  }

  private clearTimer(): void {
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; }
  }

  // ---- in Methoden gekapselt, damit Tests Netz, Zeit und Neuladen abfangen ----

  protected now(): number { return Date.now(); }

  /** Antwortet die API wieder? Jede Antwort unter 500 zählt (auch 401/429 — der Server lebt). */
  protected async probe(): Promise<boolean> {
    try {
      const res = await fetch(SERVER_RESTART_PROBE_URL, { cache: 'no-store', credentials: 'same-origin' });
      return res.status > 0 && res.status < 500;
    } catch {
      return false;
    }
  }

  protected flushQueue(): Promise<void> {
    return this.injector.get(OfflineQueueService).flushAndWait(SERVER_RESTART_FLUSH_WAIT_MS);
  }

  /** Läuft am Server eine neuere Frontend-Fassung als diese? */
  protected async newerFrontend(): Promise<boolean> {
    const server = await fetchServerVersion();
    return !!server && isNewerVersion(server, APP_VERSION);
  }

  protected reloadPage(): void {
    void this.injector.get(AppUpdateService).activateAndReload();
  }
}
