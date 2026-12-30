import { Injectable, Injector, inject } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { SwPush } from '@angular/service-worker';
import { TranslateService } from '@ngx-translate/core';
import { AuthResponse, isTokenExpired } from './auth-response';
import { OfflineService } from './offline.service';
import { SnackbarService } from './snackbar.service';
import { ClientLogService } from './client-log.service';
import { claimPrefsFor, dropAccountView, showAccountView } from './account-view';
import { localStore, readJson, removeKey, sessionStore, writeJson } from './local-json-store';

/**
 * Die Sitzung dieses Tabs: das Token im Speicher (`rookhub_user`), sein Ablauf und das lokale Aufräumen beim
 * Nutzerwechsel. Aus `AuthService` herausgelöst (Zerlegung Z34) — die Fassade bleibt der einzige Einstieg für die
 * Oberfläche; dieser Dienst kennt weder Router noch HTTP.
 *
 * <p>Abhängige Dienste (`OfflineService`, Übersetzung, Snackbar, Client-Log) holt er erst bei Bedarf aus dem
 * Injektor: sie hängen selbst am `AuthService` (Zirkelbezug beim Aufbau).</p>
 */
@Injectable({ providedIn: 'root' })
export class SessionStore {
  static readonly UserKey = 'rookhub_user';
  static readonly AdminBackupKey = 'rookhub_admin_user';
  /** Merker: ein Abmelden hat die GETEILTE Anmeldung (Cookie) noch nicht beim Server beendet. */
  static readonly SessionEndPendingKey = 'rookhub_session_end_pending';
  /**
   * Impersonation aus einem SPRUNG (Anmelde-Übergabe während einer Impersonation, 1.074.0) — im sessionStorage, gilt
   * also nur in DIESEM Tab und endet mit ihm. Solange sie steht, überlagert sie `rookhub_user`: die eigene Anmeldung
   * dieser Oberfläche (etwa das Admin-Konto) bleibt im localStorage unangetastet und gilt nach dem Ende der
   * Impersonation wieder (siehe {@link endTabImpersonation}). Andere Tabs der Oberfläche sehen davon nichts.
   */
  static readonly TabImpersonationKey = 'rookhub_tab_impersonation';

  private readonly injector = inject(Injector);
  private readonly subject = new BehaviorSubject<AuthResponse | null>(
    this.useStorageOf(this.readTabImpersonation() ?? this.readStored()));
  readonly user$ = this.subject.asObservable();

  /** Konnte die Sitzung auch nach dem Räumen der Offline-Caches nicht gespeichert werden (Quota voll
   *  / Privatmodus / gesperrter Speicher)? Sie läuft dann nur im Speicher des Tabs: ein Neuladen loggt
   *  aus. Der Nutzer erfährt es sofort per Snackbar (siehe {@link persist}). */
  storageFull = false;

  /** Die Sitzung so, wie sie im Tab steht — OHNE Ablaufprüfung (siehe {@link validUser}). */
  get value(): AuthResponse | null {
    return this.subject.value;
  }

  /** Den Speicher auf das Konto der Sitzung einstellen — VOR dem Melden, damit niemand den Stand eines anderen liest
   *  (`account-view.ts`): eine Ansicht bekommt ihren eigenen Bereich, eine Anmeldung ihre eigenen Vorgaben. */
  private useStorageOf(user: AuthResponse | null): AuthResponse | null {
    showAccountView(user?.tabScoped ? 'tab' : user?.impersonating ? 'device' : null);
    if (user && !user.impersonating && user.userId != null) claimPrefsFor(user.userId);
    return user;
  }

  private publish(user: AuthResponse | null): void {
    this.subject.next(this.useStorageOf(user));
  }

  /** Die Sitzung dieses Tabs setzen (und melden), ohne sie zu speichern. Jede andere Sitzung als eine
   *  Tab-Impersonation beendet eine solche (sonst kaeme sie mit dem naechsten Neuladen zurueck). */
  set(user: AuthResponse | null): void {
    if (!user?.tabScoped) this.dropTabImpersonation();
    this.publish(user);
  }

  /**
   * Übernimmt eine Impersonation aus einem Sprung (siehe {@link TabImpersonationKey}) für diesen Tab. Gespeichert wird
   * sie NUR im sessionStorage — die eigene Anmeldung der Oberfläche (`rookhub_user`) wird weder überschrieben noch
   * gesichert, und ein Admin-Token gibt es hier nicht (es bleibt in RookHub).
   *
   * @returns `false`, wenn der sessionStorage nicht schreibbar ist — dann gilt die Impersonation nur bis zum Neuladen.
   */
  startTabImpersonation(user: AuthResponse): boolean {
    const tabUser: AuthResponse = { ...user, impersonating: true, tabScoped: true };
    delete tabUser.adopted;
    const ok = writeJson(sessionStore(), SessionStore.TabImpersonationKey, tabUser);
    dropAccountView('tab');
    this.publish(tabUser);
    return ok;
  }

  private dropTabImpersonation(): void {
    removeKey(sessionStore(), SessionStore.TabImpersonationKey);
    dropAccountView('tab');
  }

  /**
   * Beendet die Tab-Impersonation: der Tab kehrt zur eigenen Anmeldung dieser Oberfläche zurück (oder ist abgemeldet,
   * wenn es keine gibt). Bewusst ohne Aufräumen von Offline-Inhalten und ohne `session/end`: beides gehört der eigenen
   * Anmeldung, nicht der Impersonation — wie das Aussteigen in RookHub, das die Admin-Sitzung ebenfalls nur zurückholt.
   *
   * @returns die Sitzung, die jetzt gilt.
   */
  endTabImpersonation(): AuthResponse | null {
    this.dropTabImpersonation();
    this.publish(this.readStored());
    return this.validUser();
  }

  /** Die Tab-Impersonation aus dem sessionStorage — nur ein Eintrag, der sich als solche ausweist. */
  private readTabImpersonation(): AuthResponse | null {
    const user = readJson<AuthResponse>(sessionStore(), SessionStore.TabImpersonationKey);
    return user && user.tabScoped && user.impersonating && typeof user.token === 'string' ? user : null;
  }

  /**
   * Liefert den aktuellen User, loggt aber bei abgelaufenem Token automatisch
   * aus — eine abgelaufene Session gilt damit sofort als ausgeloggt, nicht erst
   * nach dem naechsten 401 vom Server.
   */
  validUser(): AuthResponse | null {
    const user = this.subject.value;
    if (user && isTokenExpired(user.token)) {
      // Die Restzeit einer Impersonation aus einem Sprung ist um: sie endet wie in RookHub — nur dass hier keine
      // Admin-Sicherung wartet, sondern höchstens die eigene Anmeldung dieser Oberfläche (die bleibt unangetastet).
      if (user.tabScoped) return this.endTabImpersonation();
      this.endExpiredSession(user.token);
      this.publish(null);
      return null;
    }
    return user;
  }

  /**
   * Eine abgelaufene Sitzung endet lokal wie ein Abmelden: Sitzung, Offline-Inhalte,
   * Nutzer-Spuren und Admin-Backup weg. Der Ablauf ist der NORMALFALL jeder Sitzung, die niemand
   * aktiv beendet (der Interceptor schickt ein abgelaufenes Token gar nicht erst, es kommt also auch
   * kein 401 → logout). Raeumte nur logout() auf, erbte der naechste Nutzer am Geraet Kursliste und
   * Downloads, die anonyme Sitzungs-Id — und der Endless-Modus schob Laufhistorie und Highscore des
   * vorigen beim ersten Oeffnen ins neue Konto, bis in die Bestenliste. Nach einer abgelaufenen
   * Impersonation (2 h) laege das Admin-Token (30/90 Tage) unbegrenzt im Speicher.
   *
   * <p>Bewusst OHNE `session/end` und ohne Navigation: das geteilte Cookie kann laengst einer anderen,
   * aktiven Anmeldung gehoeren (eine andere Oberflaeche haelt es frisch, womoeglich fuer ein anderes
   * Konto) — und beim Start laeuft das hier im Konstruktor der Fassade, wo ein HTTP-Aufruf ueber den
   * Auth-Interceptor auf den noch unfertigen `AuthService` zurueckliefe.</p>
   *
   * <p>Hat ein ANDERER Tab inzwischen eine andere Anmeldung gespeichert, gehoeren Speicher und
   * Offline-Inhalte ihr — dann endet nur die Sitzung dieses Tabs.</p>
   */
  private endExpiredSession(token: string): void {
    try {
      const stored = localStorage.getItem(SessionStore.UserKey);
      if (stored && (JSON.parse(stored) as Partial<AuthResponse> | null)?.token !== token) return;
    } catch { /* unlesbar → wie die eigene behandeln */ }
    try { localStorage.removeItem(SessionStore.UserKey); } catch { /* Storage gesperrt */ }
    this.clearLocalTraces();
    this.dropBrowserPush();
  }

  /**
   * Beim Ablauf das Push-Abo des Browsers lösen (Codereview F3-001): sonst kämen die Benachrichtigungen des
   * abgelaufenen Kontos weiter auf diesem Gerät an. Nur der Browser-Teil — mit dem abgelaufenen Token ginge die
   * Abmeldung am Server nicht durch (und HTTP ist hier tabu, siehe oben); der tote Endpunkt fällt beim nächsten
   * Versand (410) aus der Tabelle. `SwPush` direkt (ohne `PushService`, der über HttpClient am AuthService hängt);
   * Oberflächen ohne Service Worker haben keins → still.
   */
  private dropBrowserPush(): void {
    try {
      const sw = this.injector.get(SwPush, null);
      if (sw?.isEnabled) void sw.unsubscribe().catch(() => undefined);
    } catch { /* kein Service Worker in dieser Oberfläche */ }
  }

  /**
   * Die Sitzung in den localStorage schreiben — und wenn der voll ist, Platz schaffen statt aufgeben.
   *
   * <p>Der Speicher ist je Origin auf wenige MB begrenzt, und genau dorthin schreiben die
   * Offline-Caches (Bücher, Repertoires, Puzzle-Pools) bewusst viel. Scheiterte `setItem`, lebte die
   * Anmeldung nur noch im Tab: nach jedem Neuladen stand die Anmeldemaske, ohne jeden Hinweis — das
   * Flag `storageFull` wurde gesetzt und von niemandem gelesen. Die Offline-Daten sind jederzeit
   * erneut herunterladbar, die Anmeldung nicht — also weichen sie. Klappt es auch danach nicht, sagt
   * es die App wenigstens, statt den Nutzer beim nächsten Neuladen rätseln zu lassen.</p>
   *
   * @returns `true`, wenn die Sitzung jetzt im Speicher liegt.
   */
  persist(user: AuthResponse): boolean {
    // Eine Tab-Impersonation gehört nie in den localStorage (dort liegt die eigene Anmeldung der Oberfläche).
    if (user.tabScoped) return writeJson(sessionStore(), SessionStore.TabImpersonationKey, user);
    const json = JSON.stringify(user);
    try { localStorage.setItem(SessionStore.UserKey, json); this.storageFull = false; return true; }
    catch { /* voll oder gesperrt → einmal räumen und erneut versuchen */ }

    try { this.injector.get(OfflineService).clearAll(); } catch { /* Storage/DI nicht verfügbar */ }
    try {
      localStorage.setItem(SessionStore.UserKey, json);
      this.storageFull = false;
      this.notifyStorage('auth.storage.evicted', 'storage_full_evicted', false);
      return true;
    } catch {
      this.storageFull = true;
      this.notifyStorage('auth.storage.full', 'storage_full', true);
      return false;
    }
  }

  /** Nutzer informieren + Diagnose-Event für Kibana — beides best-effort, hier darf nichts werfen
   *  (die Anmeldung selbst ist längst gültig). */
  private notifyStorage(i18nKey: string, kind: string, warn: boolean): void {
    try {
      const text = this.injector.get(TranslateService).instant(i18nKey);
      const snack = this.injector.get(SnackbarService);
      if (warn) snack.warn(text, { duration: 10000 }); else snack.info(text, { duration: 8000 });
    } catch { /* ohne Übersetzung/Snackbar (Tests, sehr früher Start) bleibt es still */ }
    try { this.injector.get(ClientLogService).report(kind); } catch { /* egal */ }
  }

  /** Was beim Nutzerwechsel am Geraet lokal verschwinden muss — beim Abmelden, beim Wechsel auf die geteilte
   *  Anmeldung eines anderen Kontos, beim Ablauf ({@link endExpiredSession}) und beim Kontowechsel ueber die
   *  Anmeldemaske (alles in `AuthService`). */
  clearLocalTraces(): void {
    // Lief eine Ansicht, fällt ihr Bereich weg; geräumt wird danach der Gerätespeicher selbst.
    showAccountView(null);
    dropAccountView('device');
    removeKey(localStore(), SessionStore.AdminBackupKey);
    // Geräte-lokale Offline-Inhalte (heruntergeladene Repertoires/Kurse, Kursliste, Tagespuzzle,
    // Pools) beim Abmelden löschen — sonst blieben sie für den NÄCHSTEN Nutzer desselben Geräts
    // les-/sichtbar. Die Offline-Schreib-Queue bleibt bewusst bestehen (sie ist user-gestempelt und
    // geht nur unter demselben Konto raus) → gemerkte Lösungen überstehen ein versehentliches Logout.
    // clearOnLogout (nicht clearAll): räumt zusätzlich die lokalen Nutzer-SPUREN ab. Der
    // Endless-Modus überträgt lokale Läufe beim ersten Öffnen ins Konto — auf einem geteilten Gerät
    // erbte der nächste Nutzer sonst Laufhistorie und Highscore des vorigen, sichtbar bis in die
    // Bestenliste; ebenso Kalkulations-Notizen, lokalen Kursfortschritt und den Menü-Snapshot.
    try { this.injector.get(OfflineService).clearOnLogout(); } catch { /* Storage/DI nicht verfügbar */ }
  }

  /** Steht ein Ende der geteilten Anmeldung noch aus (siehe `AuthService.logout`)? */
  get sessionEndPending(): boolean {
    try { return localStorage.getItem(SessionStore.SessionEndPendingKey) !== null; } catch { return false; }
  }

  setSessionEndPending(pending: boolean): void {
    try {
      if (pending) localStorage.setItem(SessionStore.SessionEndPendingKey, '1');
      else localStorage.removeItem(SessionStore.SessionEndPendingKey);
    } catch { /* Speicher voll/gesperrt: dann bleibt es beim einmaligen Versuch */ }
  }

  /** Die gespeicherte Sitzung lesen; unlesbar → entfernen. */
  readStored(): AuthResponse | null {
    try {
      const stored = localStorage.getItem(SessionStore.UserKey);
      if (!stored) return null;
      // Auch ein abgelaufenes Token zurueckgeben: die Fassade beendet es im Konstruktor per validUser() wie
      // einen Ablauf mitten in der Sitzung (endExpiredSession).
      return JSON.parse(stored);
    } catch {
      try { localStorage.removeItem(SessionStore.UserKey); } catch { }
      return null;
    }
  }
}
