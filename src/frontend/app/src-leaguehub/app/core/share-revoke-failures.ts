import { Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '@rh/core/auth.service';
import { readJson, removeKey, sessionStore, writeJson } from '@rh/core/local-json-store';
import { ClubContextService } from './club-context.service';
import { LeagueApiService } from './league-api.service';

/** Ein angelegter Teilen-Link samt Konto und Verein, denen er gehört: Nur mit beiden lässt er sich widerrufen. */
export interface ShareRef { token: string; name: string; userId: number | null; club: number | null; }

/** Ein Teilen-Link, der noch gilt, obwohl er widerrufen werden sollte. */
export interface RevokeFailure extends ShareRef { busy: boolean; }

export const SHARE_REVOKES_KEY = 'lh-share-revokes';

const isRef = (x: Partial<ShareRef> | null): x is ShareRef =>
  !!x && typeof x.token === 'string' && typeof x.name === 'string' && typeof x.userId === 'number' && (x.club === null || typeof x.club === 'number');

/**
 * Widerruf von Teilen-Links und die gescheiterten Widerrufe: Der Link gilt weiter, also muss es der Nutzer erfahren, egal wo er
 * gerade steht. Gezeigt in der Hülle (`LeagueHubAppComponent`), nur dem Konto, das widerrufen wollte. Im sessionStorage liegen
 * die offenen Widerrufe des angemeldeten Kontos (Neuladen, Vereinswechsel), nie die eines anderen.
 */
@Injectable({ providedIn: 'root' })
export class ShareRevokeFailures {
  private readonly api = inject(LeagueApiService);
  private readonly clubs = inject(ClubContextService);
  private readonly userId = signal<number | null>(null);
  private readonly list = signal<readonly RevokeFailure[]>(this.restore());
  /** Dieser Link steht gerade im Teilen-Kasten seiner Begegnung, samt Meldung und Knopf. */
  readonly boxed = signal<string | null>(null);
  readonly shown = computed(() => this.list().filter(f => f.userId === this.userId() && f.token !== this.boxed()));

  constructor() {
    inject(AuthService).currentUser$.pipe(takeUntilDestroyed()).subscribe(u => { this.userId.set(u?.userId ?? null); this.save(); });
  }

  /** Der eben angelegte Link, gebunden an das angemeldete Konto und seinen Verein. */
  ref(token: string, name: string): ShareRef { return { token, name, userId: this.userId(), club: this.clubs.current()?.id ?? null }; }

  /** Widerrufen; `false` = der Link gilt weiter und ist vorgemerkt. */
  async revoke(ref: ShareRef): Promise<boolean> {
    const gone = await this.delete(ref);
    this.list.update(l => l.filter(f => f.token !== ref.token));
    if (!gone) this.list.update(l => [...l, { ...ref, busy: false }]);
    this.save();
    return gone;
  }

  async retry(f: RevokeFailure): Promise<void> {
    if (f.busy || f.userId !== this.userId()) return;
    this.list.update(l => l.map(x => x.token === f.token ? { ...x, busy: true } : x));
    const { busy: _, ...ref } = f;
    await this.revoke(ref);
  }

  /** Hinweis schließen; nicht, solange noch ein Versuch läuft. */
  dismiss(token: string): void {
    this.list.update(l => l.filter(f => f.token !== token || f.busy));
    this.save();
  }

  /** Ein 404 kann „schon widerrufen“ heißen oder „gehört einem anderen Verein“: Erst wenn es den Link gar nicht mehr gibt, ist er weg. */
  private async delete(ref: ShareRef): Promise<boolean> {
    try { await this.api.deleteShare(ref.token, ref.club); return true; }
    catch (e) { if (!notFound(e)) return false; }
    try { await this.api.shareTarget(ref.token); return false; }
    catch (e) { return notFound(e); }
  }

  private restore(): RevokeFailure[] {
    const stored = readJson<Partial<ShareRef>[]>(sessionStore(), SHARE_REVOKES_KEY);
    return Array.isArray(stored) ? stored.filter(isRef).map(r => ({ ...r, busy: false })) : [];
  }

  private save(): void {
    const own = this.list().filter(f => f.userId !== null && f.userId === this.userId()).map(({ busy: _, ...ref }) => ref);
    if (own.length) writeJson(sessionStore(), SHARE_REVOKES_KEY, own); else removeKey(sessionStore(), SHARE_REVOKES_KEY);
  }
}

const notFound = (e: unknown): boolean => (e as { status?: number } | null)?.status === 404;
