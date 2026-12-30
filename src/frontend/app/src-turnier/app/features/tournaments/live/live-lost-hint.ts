import { signal } from '@angular/core';
import { LiveState, LiveStreamEvent } from './live-boards.models';
import { LIVE_LOST_GRACE_MS } from './live-boards.util';

/** Abriss, den eine Seite zeigen darf — zugleich der Schlüssel unter `tournaments.live.state.*`. */
export type LiveLostState = Extract<LiveState, 'reconnecting' | 'offline'>;

/** Schlüssel der eigenen Verbindung neben den Runden-Kennungen. */
const CONNECTION = '';

/**
 * Verbindungshinweis der Seiten, die nur Bretter fremder Übertragungen zeigen (verfolgte Spieler, Lichess-Runde): die
 * eigene Verbindung (`state`) und jede Runde können abreißen. Jedes Ereignis einer Runde (`ext-*`) belegt die eigene
 * Verbindung; den Zustand der Runde nennen nur `ext-state` und der Vollstand (`ext-snapshot`) — ein einzelnes Brett
 * (`ext-game`) kann auch eine Engine-Bewertung sein, während die Quelle weg ist. Gezeigt wird ein Abriss wie bei den
 * Live-Brettern erst nach {@link LIVE_LOST_GRACE_MS}. Die Seite ruft {@link reset}, wenn sie den Strom schließt.
 */
export class LiveLostHint {
  readonly state = signal<LiveLostState | null>(null);

  private readonly lost = new Map<string, LiveLostState>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  observe(e: LiveStreamEvent): void {
    switch (e.type) {
      case 'state': this.mark(CONNECTION, e.state); break;
      case 'ext-state':
      case 'ext-snapshot':
        this.lost.delete(CONNECTION);
        this.mark(e.round, e.state);
        break;
      case 'ext-game':
      case 'ext-error':
        this.mark(CONNECTION, 'live');
        break;
    }
  }

  reset(): void {
    this.lost.clear();
    this.show();
  }

  private mark(key: string, s: LiveState): void {
    if (s === 'reconnecting' || s === 'offline') this.lost.set(key, s); else this.lost.delete(key);
    this.show();
  }

  private show(): void {
    const next = this.lost.get(CONNECTION) ?? [...this.lost.values()][0] ?? null;
    if (!next || this.state()) {
      if (this.timer) { clearTimeout(this.timer); this.timer = null; }
      this.state.set(next);
      return;
    }
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.state.set(this.lost.get(CONNECTION) ?? [...this.lost.values()][0] ?? null);
    }, LIVE_LOST_GRACE_MS);
  }
}
