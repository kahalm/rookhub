import { HttpClient, HttpContext, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { DestroyRef, Injectable, WritableSignal, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { distinctUntilChanged, map, skip } from 'rxjs';
import { newAnonSessionId } from '../../core/anon-session';
import { AuthService } from '../../core/auth.service';
import { registerLogoutFlush } from '../../core/logout-flush';
import { OFFLINE_QUEUE_RETRY_BACKOFF_MS, isTransientHttpStatus } from '../../core/offline-queue.service';
import { SEND_AS_USER } from '../../core/send-as-user';
import { AccountState, EndgameArea, EndgameProgress, KEY_PREFIX, Stored, confirmedOf, mergeAccount, storedArea, uploadOf } from './endgame-progress';

const URL = '/api/endgames/progress';
/** Mehrere Änderungen kurz nacheinander gehen zusammen hinaus. */
export const SYNC_DELAY_MS = 500;

/**
 * Gleicht den Endspieltrainer mit dem Konto ab (docs/api/endspieltrainer.md). Gespeichert wird immer zuerst am Gerät; der
 * Eintrag dort IST die Warteschlange, deshalb braucht es `OfflineQueueService` hier nicht: jeder Abgleich schickt den ganzen Stand.
 */
@Injectable({ providedIn: 'root' })
export class EndgameSync {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly changes = signal(0);
  /** Steigt, sobald sich gespeicherter Fortschritt oder Einstellungen geändert haben. */
  readonly revision = this.changes.asReadonly();

  private readonly signedIn: WritableSignal<EndgameProgress>;

  /** Angesehenes fremdes Konto: nur im Speicher, nichts davon ans Gerät oder an den Server. */
  private view: { userId: number; area: EndgameArea } | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private busy = false;
  private again = false;
  /** Hier liegt etwas, das der Server noch nicht bestätigt hat. */
  private unsent = false;
  private failures = 0;

  constructor() {
    this.signedIn = signal(this.store());
    const destroyRef = inject(DestroyRef);
    this.auth.currentUser$.pipe(map(u => u?.userId ?? null), distinctUntilChanged(), skip(1), takeUntilDestroyed()).subscribe(() => {
      this.view = null;
      this.failures = 0;
      this.signedIn.set(this.store());
      this.bump();
      this.request();
    });
    const online = () => { if (this.unsent) this.request(); };
    const visibility = () => {
      if (document.visibilityState === 'visible') this.request(); else if (this.unsent) this.run();
    };
    const storage = (e: StorageEvent) => { if (!e.key || e.key.startsWith(KEY_PREFIX)) this.bump(); };
    window.addEventListener('online', online);
    window.addEventListener('storage', storage);
    document.addEventListener('visibilitychange', visibility);
    const unregister = registerLogoutFlush(token => { if (this.unsent && !this.auth.isImpersonating) this.run(token); });
    destroyRef.onDestroy(() => {
      clearTimeout(this.timer);
      window.removeEventListener('online', online);
      window.removeEventListener('storage', storage);
      document.removeEventListener('visibilitychange', visibility);
      unregister();
    });
  }

  /** Stand des angemeldeten Kontos (oder des Geräts ohne Konto). */
  store(): EndgameProgress {
    const userId = this.auth.currentUser?.userId;
    if (userId && this.auth.isImpersonating) return new EndgameProgress(userId, this.viewOf(userId), () => this.bump(), true);
    return new EndgameProgress(userId, storedArea(userId), () => {
      this.bump();
      if (userId) { this.unsent = true; this.request(); }
    });
  }

  /** Wie {@link store}, aber zum Lesen in einem `computed`: `store()` fragt die Anmeldung ab und beendet dabei eine abgelaufene. */
  shown(): EndgameProgress { return this.signedIn(); }

  /** Beim Öffnen einer Übung: Stand vom Gerät, der Abgleich läuft nebenher. */
  open(): EndgameProgress {
    const store = this.store();
    store.takeArrived();
    this.request();
    return store;
  }

  /** Für die nächste Stellung und jede Einstellung: derselbe Stand, außer es ist inzwischen ein anderes Konto angemeldet. Eine abgelaufene Anmeldung
   *  ändert nichts, das Ergebnis gehört weiter dem Konto, das die Übung begonnen hat. */
  current(store: EndgameProgress): EndgameProgress {
    const userId = this.auth.currentUser?.userId;
    return userId && userId !== store.userId ? this.store() : store;
  }

  /** Abgleich anstoßen; ohne Konto passiert nichts. */
  request(delay = SYNC_DELAY_MS): void {
    const userId = this.auth.currentUser?.userId;
    if (!userId) return;
    // Die Kennung entsteht hier und wird erst nach der Wartezeit gelesen: legen zwei Tabs sie zugleich an, nehmen beide dieselbe.
    if (!this.auth.isImpersonating) {
      const area = storedArea(userId), all = area.read();
      if (typeof all.device !== 'string') area.write({ ...all, device: newAnonSessionId() });
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), delay);
  }

  /** @param token Beim Abmelden: Token der endenden Sitzung. */
  private run(token?: string): void {
    clearTimeout(this.timer);
    const userId = this.auth.currentUser?.userId;
    if (!userId) return;
    if (this.busy && !token) { this.again = true; return; }
    const view = this.auth.isImpersonating;
    const area = view ? this.viewOf(userId) : storedArea(userId);
    const stored = area.read(), sent = view ? null : uploadOf(stored), before = confirmedOf(stored);
    if (!view && !sent) return;   // Speicher gesperrt: ohne feste Kennung zählte jeder Aufruf als neues Gerät
    this.busy = true;
    this.unsent = false;
    const options = {
      context: new HttpContext().set(SEND_AS_USER, userId),
      ...(token ? { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) } : {}),
    };
    (sent ? this.http.put<AccountState>(URL, sent, options) : this.http.get<AccountState>(URL, options)).subscribe({
      next: state => {
        this.busy = false;
        this.failures = 0;
        // In den Eintrag des Kontos, das gefragt hat, auch wenn inzwischen ein anderes angemeldet ist.
        area.write(mergeAccount(area.read(), state, before));
        this.bump();
        this.next();
      },
      error: (e: HttpErrorResponse) => {
        this.busy = false;
        this.unsent = !view;
        if (isTransientHttpStatus(e.status)) {
          this.again = false;
          this.request(OFFLINE_QUEUE_RETRY_BACKOFF_MS[Math.min(this.failures++, OFFLINE_QUEUE_RETRY_BACKOFF_MS.length - 1)]);
        } else this.next();
      },
    });
  }

  private next(): void {
    if (!this.again) return;
    this.again = false;
    this.request();
  }

  private viewOf(userId: number): EndgameArea {
    if (this.view?.userId !== userId) {
      let stored: Stored = {};
      this.view = { userId, area: { read: () => stored, write: v => { stored = v; return true; } } };
    }
    return this.view.area;
  }

  private bump(): void { this.changes.update(n => n + 1); }
}
