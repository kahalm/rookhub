import { Injectable, signal } from '@angular/core';

/** Ein Teilen-Link, der noch gilt, obwohl er widerrufen werden sollte. */
export interface RevokeFailure { token: string; name: string; busy: boolean; again: () => Promise<unknown>; }

/**
 * Gescheiterte Widerrufe, deren Begegnung nicht mehr zu sehen ist: Der Link gilt weiter, also muss es der Nutzer erfahren, egal wo er
 * gerade steht. Gezeigt in der Hülle (`LeagueHubAppComponent`).
 */
@Injectable({ providedIn: 'root' })
export class ShareRevokeFailures {
  readonly list = signal<readonly RevokeFailure[]>([]);

  add(token: string, name: string, again: () => Promise<unknown>): void {
    this.dismiss(token);
    this.list.update(l => [...l, { token, name, busy: false, again }]);
  }

  dismiss(token: string): void { this.list.update(l => l.filter(f => f.token !== token)); }

  async retry(f: RevokeFailure): Promise<void> {
    if (f.busy) return;
    this.busy(f.token, true);
    try { await f.again(); this.dismiss(f.token); } catch { this.busy(f.token, false); }
  }

  private busy(token: string, busy: boolean): void { this.list.update(l => l.map(f => f.token === token ? { ...f, busy } : f)); }
}
