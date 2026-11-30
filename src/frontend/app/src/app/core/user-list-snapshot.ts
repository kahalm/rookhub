import { SessionStore } from './session-store';

/**
 * Zuletzt geladene Übersichtsliste (Repertoires, Kurse …) samt Nutzer — nur im Speicher des Tabs. Zurück aus einem
 * Eintrag zeigt die Übersicht damit SOFORT den letzten Stand und lädt still nach (Stale-while-revalidate), statt mit
 * Ladekreis auf den Server zu warten (gemeldet 30.11.2026: `/api/repertoires` bis 4,5 s, `/api/courses` bis 1,4 s).
 * Je Nutzer: nach einem Konto-Wechsel (Impersonation, Abmelden) erscheint nie die fremde Liste.
 * Gleichartige Übersichten nutzen DIESEN Baustein (DESIGN 8, „Gleichartige Übersichten“).
 */
export class UserListSnapshot<T> {
  private snap: { userId: number; items: T[] } | null = null;

  constructor(private readonly session: SessionStore) {}

  /** Nutzer, für den gerade geladen wird — beim ABSENDEN merken, nicht bei der Antwort. */
  currentUserId(): number | null {
    return this.session.value?.userId ?? null;
  }

  /** Letzte Liste des angemeldeten Nutzers, sonst null (erstes Öffnen, anderer Nutzer, abgemeldet). */
  get(): T[] | null {
    const uid = this.currentUserId();
    return uid != null && this.snap?.userId === uid ? this.snap.items : null;
  }

  set(userId: number | null, items: T[]): void {
    this.snap = userId != null ? { userId, items } : null;
  }
}
