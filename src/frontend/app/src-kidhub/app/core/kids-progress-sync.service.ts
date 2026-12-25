import { DestroyRef, Injectable, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '@rh/core/auth.service';
import { registerLogoutFlush } from '@rh/core/logout-flush';
import { KidsApiService } from './kids-api.service';
import { KidsEndlessStore } from './kids-endless.store';
import { KidsProgressDto, KidsProgressStore } from './kids-progress.store';
import { KidsStarsStore } from './kids-stars.store';

/** So lange nach der letzten Aenderung, bevor der Stand hinaufgeht — ein Durchgang sind viele kleine Schritte. */
export const SYNC_DEBOUNCE_MS = 800;

/** Ungesicherte Stände abgemeldeter Konten, je Konto-Id — gehen nur unter demselben Konto hinauf. */
export const UNSYNCED_KEY = 'rh-kids-unsynced-v1';

export type KidsSyncState = 'off' | 'saving' | 'saved' | 'offline';

/**
 * Gleicht den KidHub-Fortschritt mit dem Konto ab, solange jemand angemeldet ist:
 * <ul>
 *   <li>beim Anmelden (und beim Start angemeldet) den ganzen hiesigen Stand hinauf — der Server fuehrt
 *       ihn mit dem Konto zusammen, also auch, was das Kind vorher OHNE Konto gespielt hat;</li>
 *   <li>nach jeder Aenderung (gebuendelt), wenn der Tab wieder sichtbar wird (anderes Geraet) und wenn das
 *       Netz zurueck ist;</li>
 *   <li>beim Abmelden bleibt der Stand im Konto, hier wird alles geleert (Stufen, Kurse, Endlos, Sternenjagd) — auf einem
 *       geteilten Tablet soll das naechste Kind nicht mit fremden Sternen anfangen (und die nicht in SEIN Konto
 *       uebernehmen);</li>
 *   <li>was dabei noch nicht im Konto liegt (kein Netz, Abgleich noch nicht gelaufen), geht mit dem letzten Token der
 *       Sitzung hinauf und wartet ausserdem unter {@link UNSYNCED_KEY} mit der Konto-Id: beim naechsten Anmelden DESSELBEN
 *       Kontos geht es hinauf, ein anderes Konto sieht und uebernimmt es nie. Ebenso der Stand eines anderen Kontos, der
 *       beim Anmelden noch hier liegt.</li>
 * </ul>
 * Scheitert ein Abgleich, bleibt alles lokal; der naechste Anlass holt ihn nach.
 */
@Injectable({ providedIn: 'root' })
export class KidsProgressSync {
  private readonly auth = inject(AuthService);
  private readonly api = inject(KidsApiService);
  private readonly store = inject(KidsProgressStore);
  private readonly endless = inject(KidsEndlessStore);
  private readonly stars = inject(KidsStarsStore);

  readonly state = signal<KidsSyncState>('off');

  private userId: number | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inFlight = false;
  private again = false;
  /** Der Stand (JSON), den das Konto zuletzt bestaetigt hat — alles andere gilt als ungesichert. */
  private confirmed: string | null = null;

  constructor() {
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(registerLogoutFlush(token => this.flush(token)));
    this.auth.currentUser$.pipe(takeUntilDestroyed(destroyRef)).subscribe(user => this.onUser(user?.userId ?? null));
    effect(() => {
      this.store.revision();
      this.endless.runs();
      this.stars.revision();
      untracked(() => this.schedule());
    });
    const wake = () => { if (document.visibilityState !== 'hidden') this.push(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    destroyRef.onDestroy(() => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      clearTimeout(this.timer);
    });
  }

  private onUser(id: number | null): void {
    if (id === this.userId) return;
    const previous = this.userId;
    this.userId = id;
    // Wem der Stand hier gehoert: dem Konto, das gerade endet (abgemeldet oder direkter Wechsel A → B, geteilte Anmeldung
    // bzw. anderer Tab), sonst dem vermerkten. Ohne Konto gespielt (`null`) uebernimmt ihn, wer sich anmeldet.
    const owner = previous ?? this.store.owner();
    if (owner !== null && owner !== id) {
      this.park(owner);
      this.store.clear();
      this.endless.clear();
      this.stars.clear();
    }
    this.confirmed = null;
    if (id === null) {
      clearTimeout(this.timer);
      this.state.set('off');
      return;
    }
    for (const waiting of this.parked()[id] ?? []) this.adopt(waiting, id);
    this.push();
  }

  private dto(): KidsProgressDto {
    // Endlos und Sternenjagd seit 1.020.0 mit im Konto (der Server vereinigt, hier wird die Antwort übernommen).
    return { ...this.store.toDto(), endless: this.endless.toDto(), stars: this.stars.toDto() };
  }

  private adopt(d: KidsProgressDto, id: number): void {
    this.store.adopt(d, id);
    this.endless.adopt(d.endless);
    this.stars.adopt(d.stars);
  }

  /** Letzter Versuch vor dem Abmelden, mit dem Token der endenden Sitzung. */
  private flush(token: string): void {
    const id = this.userId;
    const dto = this.dto();
    const sent = JSON.stringify(dto);
    if (id === null || sent === this.confirmed || isEmpty(dto)) return;
    this.api.syncProgress(dto, token).subscribe({ next: () => this.unpark(id, sent), error: () => { /* wartet am Geraet */ } });
  }

  /** Ungesichertes fuer sein Konto zurueckstellen. Eine Liste je Konto: zwei offene Tabs stellen je ihren Stand dazu. */
  private park(id: number): void {
    const dto = this.dto();
    const json = JSON.stringify(dto);
    if (json === this.confirmed || isEmpty(dto)) return;
    const all = this.parked();
    const list = all[id] ?? [];
    if (!list.some(d => JSON.stringify(d) === json)) this.saveParked({ ...all, [id]: [...list, dto] });
  }

  /** Das Konto hat den Stand: nur diesen (`json`) oder alles Wartende dieses Kontos wegnehmen. */
  private unpark(id: number, json?: string): void {
    const all = this.parked();
    if (!all[id]) return;
    this.saveParked({ ...all, [id]: json ? all[id].filter(d => JSON.stringify(d) !== json) : [] });
  }

  private parked(): Record<number, KidsProgressDto[]> {
    try {
      const all = JSON.parse(localStorage.getItem(UNSYNCED_KEY) ?? '{}') as Record<number, KidsProgressDto[]> | null;
      return all && typeof all === 'object' ? all : {};
    } catch { return {}; }
  }

  private saveParked(all: Record<number, KidsProgressDto[]>): void {
    const waiting = Object.entries(all).filter(([, list]) => list.length);
    try {
      if (waiting.length) localStorage.setItem(UNSYNCED_KEY, JSON.stringify(Object.fromEntries(waiting)));
      else localStorage.removeItem(UNSYNCED_KEY);
    } catch { /* Speicher voll/gesperrt */ }
  }

  private schedule(): void {
    if (this.userId === null) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.push(), SYNC_DEBOUNCE_MS);
  }

  /** Den Stand jetzt hinaufschicken; laeuft schon einer, direkt danach noch einmal. */
  push(): void {
    const id = this.userId;
    if (id === null) return;
    if (this.inFlight) { this.again = true; return; }
    clearTimeout(this.timer);
    this.inFlight = true;
    this.state.set('saving');
    const dto = this.dto();
    const sent = JSON.stringify(dto);
    this.api.syncProgress(dto).subscribe({
      next: merged => {
        // Inzwischen abgemeldet oder ein anderes Konto: die Antwort gehoert nicht mehr hierher.
        if (this.userId === id) {
          // Hat das Kind inzwischen weitergespielt, kennt das Konto den Stand noch nicht ganz.
          const complete = JSON.stringify(this.dto()) === sent;
          this.adopt(merged, id);
          this.confirmed = complete ? JSON.stringify(this.dto()) : null;
          if (complete) this.unpark(id);
          this.state.set('saved');
        }
        this.done();
      },
      error: () => {
        if (this.userId === id) this.state.set('offline');
        this.done();
      },
    });
  }

  private done(): void {
    this.inFlight = false;
    if (this.again) {
      this.again = false;
      this.push();
    }
  }
}

/** Nichts gespielt — nichts aufzuheben. */
function isEmpty(d: KidsProgressDto): boolean {
  return !d.levels.length && !d.courses.length && !d.endless?.runs.length && !d.endless?.best
    && !d.stars?.done.length && !d.stars?.unlocked.length;
}
