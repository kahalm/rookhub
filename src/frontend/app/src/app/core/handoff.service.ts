import { DestroyRef, Injectable, Injector, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, UrlTree } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom, take } from 'rxjs';
import { AuthService, AuthResponse } from './auth.service';
import { HandoffReady } from './handoff-ready';
import { localStore, readRaw, removeKey, sessionStore, writeRaw } from './local-json-store';
import { carryPreferences } from './moved-preferences';
import { ORG_SITE_URLS, accountHomeUrl, clubHubUrl, crossSiteKey, crossSiteUrl, isProdSite, leagueHubUrl, movedSiteUrl, partnerSiteUrl, rememberRookHubHome, rookHubUrlForLeagueHub, surfaceOf, Surface } from './partner-site';
import { sanitizeReturnUrl } from './return-url.util';
import { SnackbarService } from './snackbar.service';

/**
 * Wohin die Startadresse „/“ Gaeste schickt (app.routes.ts, UX-025) — Angemeldete landen auf dem Dashboard.
 * Hier statt in der Routentabelle, weil auch {@link HandoffService} ihn kennen muss und die Schwesterseiten
 * diesen Dienst mitbringen, die Routentabelle der Haupt-App aber nicht.
 */
export const GUEST_START_URL = '/puzzles';

/**
 * Will dieser Klick einen neuen Tab? Strg/Cmd/Umschalt + Klick oder die mittlere Maustaste (`auxclick`) — so, wie es
 * der Browser bei einem gewoehnlichen Link haelt. Die Spruenge hier sind Knoepfe (der Einmal-Code entsteht erst beim
 * Klick), der Browser kann es ihnen also nicht selbst ansehen (0.969.1).
 */
export function wantsNewTab(ev?: MouseEvent | null): boolean {
  return !!ev && (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button === 1);
}

/** Ergaenzt die Zieladresse des Umzugs (`searchParams`, `hash`), bevor die Anmeldung angehaengt und gesprungen wird. */
export type PrepareTarget = (target: URL) => void | Promise<void>;

/**
 * Der Sprung zwischen RookHub und der Turnierseite.
 *
 * <p>Beide liegen auf verschiedenen Origins und teilen den `localStorage` NICHT — wer hier
 * angemeldet ist, ist es drueben nicht, obwohl dasselbe Konto dahintersteht. Der Sprung holt
 * deshalb einen Einmal-Code (60 s, einmal einloesbar) und haengt ihn an die Ziel-URL; die
 * Gegenseite tauscht ihn beim Start gegen ihre eigene Anmeldung. Wo es die geteilte Anmeldung (unten)
 * gibt, tauscht der Server ihn nur gegen das Cookie DESSELBEN Kontos — das Holen des Codes legt es an;
 * ein fremder Code, den jemand einem anderen Browser unterschiebt, meldet dort niemanden an (F1-008).</p>
 *
 * <p>Ohne Anmeldung wird schlicht ohne Code gesprungen: dann landet man drueben auf der oeffentlichen Seite bzw. der
 * Anmeldemaske.</p>
 *
 * <p><b>Waehrend einer Admin-Impersonation</b> (seit 1.074.0; vorher ohne Code, Befund A1-001) traegt der Code die
 * Impersonation mit — als eigener Parameter {@link ImpersonationParam}, damit die Gegenseite ihn auch dann einloest,
 * wenn dort schon jemand (etwa der Admin selbst) angemeldet ist. Der Server macht daraus wieder ein Impersonations-Token
 * (imp-Claim, derselbe Admin, nur die Restlaufzeit, kein geteiltes Cookie); drueben gilt es nur in DIESEM Tab
 * ({@link AuthService.adoptTabImpersonation}) und ueberlagert die eigene Anmeldung, ohne sie zu ersetzen.</p>
 *
 * <p>Der Code deckt aber nur den KLICK im Menue ab. Wer die Turnierseite direkt aufruft, nachdem
 * er sich vorhin in RookHub angemeldet hat, bringt keinen mit — dafuer gibt es die GETEILTE
 * Anmeldung: der Server legt beim Anmelden ein Cookie auf der gemeinsamen Elterndomaene ab, und
 * <c>consumeIncoming</c> tauscht es beim Start gegen eine eigene Anmeldung (siehe
 * <c>SharedSessionService</c> auf der Serverseite).</p>
 *
 * <p><b>Ueber die Domaingrenze</b> (*.rookhub.org ↔ *.oberschmid.homes, seit 1.189.0) gibt es kein gemeinsames Cookie, das den
 * Browser ausweist. Dort holt die ZIELSEITE die Anmeldung ab (PKCE): der Sprung nennt nur, woher er kommt
 * ({@link SourceParam}); das Ziel merkt sich einen zufaelligen Pruefwert im sessionStorage und schickt den Browser mit
 * dessen Hash zur Quelle ({@link TargetParam}, {@link ChallengeParam}); die stellt einen daran gebundenen Code aus und
 * schickt zurueck. Einloesen kann ihn nur, wer den Pruefwert hat — ein untergeschobener fremder Code meldet niemanden an.
 * Alle Adressen kommen aus der festen Liste in `partner-site.ts`. Besteht auf der Domain des Ziels schon eine geteilte
 * Anmeldung, gilt die: gefragt wird nur, wenn dort niemand angemeldet ist. Ist es ein anderes Konto als auf der Quelle
 * ({@link AccountParam}), sagt es die Seite. Eine Impersonation nimmt diesen Weg auch innerhalb von rookhub.org.</p>
 *
 * <p>Eine so UEBERNOMMENE Anmeldung endet mit der geteilten (siehe {@link verifyAdoptedSession}):
 * wer sich in RookHub abmeldet, loescht das Cookie — und KidHub, Turnierseite und LeagueHub, die
 * es beim Start gegen ein eigenes 30-Tage-Token getauscht haben, melden sich beim naechsten Abgleich
 * ebenfalls ab, statt den naechsten Nutzer am Geraet im fremden Konto weiterarbeiten zu lassen.</p>
 */
@Injectable({ providedIn: 'root' })
export class HandoffService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private readyState = inject(HandoffReady);
  private injector = inject(Injector);

  /** Parametername in der Ziel-URL. */
  static readonly Param = 'h';

  /** Parametername fuer einen Code aus einer Impersonation (1.074.0) — siehe Klassenkommentar. */
  static readonly ImpersonationParam = 'hi';

  /** Sprung ueber die Domaingrenze: Schluessel der Quelle (`…Imp`: dort laeuft gerade eine Impersonation). */
  static readonly SourceParam = 'hs';
  static readonly SourceImpersonationParam = 'hsi';
  /** Rueckfrage des Ziels bei der Quelle: Schluessel des Ziels und Hash des Pruefwerts. */
  static readonly TargetParam = 'hto';
  static readonly ChallengeParam = 'hc';
  /** Sprung ueber die Domaingrenze: Konto-Id der Quelle (kein Nachweis, nur zum Vergleichen — siehe {@link tellOtherAccount}). */
  static readonly AccountParam = 'hu';
  /** Auf der alten Adresse auch abmelden (Knopf nach dem Abmelden auf der neuen) — gilt nur von einer unserer Adressen aus. */
  static readonly SignOutParam = 'hend';
  /** localStorage: Schluessel der alten Adresse, deren Anmeldung der Umzug hierher mitgenommen hat. */
  static readonly MovedFromKey = 'rookhub_moved_from';
  /** sessionStorage: „hier ist ein anderes Konto angemeldet" ist noch zu sagen (ueberlebt das Neuladen der Turnierseite). */
  static readonly OtherAccountKey = 'rookhub_handoff_other_account';
  /** Antwort der Quelle ohne Code (dort niemand angemeldet). */
  static readonly NoCodeParam = 'hx';
  /** sessionStorage: Pruefwert und urspruengliche Adresse, solange die Rueckfrage laeuft. */
  static readonly PendingKey = 'rookhub_handoff_pending';
  /** Laenger als das (Code lebt 60 s) wird ein Pruefwert nicht mehr benutzt. */
  static readonly PendingMs = 2 * 60_000;
  /** So lange gilt die Uebernahme waehrend eines Seitenwechsels als laufend (die Guards zeigen keine Anmeldemaske). */
  static readonly HopMs = 4_000;

  /** Tausch des geteilten Cookies — derselbe Pfad, den das Cookie traegt (`Path=/api/auth/rh-session`, N6-001). */
  static readonly SharedSessionUrl = '/api/auth/rh-session';

  /** Einloesen eines Uebergabe-Codes — UNTER dem Pfad des Cookies, damit der Browser es mitschickt: der Server
   *  tauscht den Code nur, wenn das geteilte Cookie zum selben Konto gehoert (kein Login-CSRF, Codereview F1-008). */
  static readonly ExchangeUrl = '/api/auth/rh-session/handoff';

  /** Mindestabstand zwischen zwei Abgleichen beim Zurueckkehren in den Tab — hin- und herschalten
   *  fragt nicht jedes Mal (der Endpunkt teilt sich sein IP-Fenster mit dem Abmelden).
   *
   *  <p>5 Minuten statt vorher 15 s (2026-11-28): jeder Abgleich ist ein voller rh-session-Tausch, der Server stellt
   *  dabei jedes Mal ein neues Cookie samt JWT aus — gemessen ~1000 Aufrufe in 48 h von EINEM LeagueHub-Nutzer, der
   *  zwischen Fenstern wechselt. Ein Abmelden in RookHub kommt hier spaetestens 5 Minuten spaeter an (beim naechsten
   *  Zurueckkehren in den Tab danach); fuer den Vereins-PC-Fall (A1-005: der Naechste setzt sich hin) reicht das, und
   *  ein frischer Start der Seite gleicht ohnehin sofort ab.</p> */
  static readonly RecheckGapMs = 5 * 60_000;

  /** Der Tab ist fuer die Anmeldung gerade zur anderen Domain unterwegs — auch wenn {@link consumeIncoming} schon fertig ist
   *  (langsames Netz). Wer selbst wegspringen will, laesst es dann: er kommt mit der Antwort wieder dran. */
  leaving = false;

  private watching = false;
  private lastCheck = 0;
  private checking: Promise<'same' | 'changed' | 'unknown'> | null = null;
  /** Konto, das auf der Quelle des Sprungs angemeldet war. */
  private sourceAccount: string | null = null;

  /** Adresse der Schwesterseite, oder `null` (dann keinen Sprung anbieten). */
  get partnerUrl(): string | null { return partnerSiteUrl(); }

  /** Springt zur Schwesterseite — angemeldet, wenn es geht. `path` ohne fuehrenden Schraegstrich. */
  async jump(path = ''): Promise<void> {
    const base = this.partnerUrl;
    if (base) await this.jumpTo(base, path);
  }

  /** Adresse von LeagueHub zu diesem RookHub, oder `null`. */
  get leagueHubUrl(): string | null { return leagueHubUrl(); }

  /** Springt nach LeagueHub (derselbe Weg wie zur Schwesterseite: Einmal-Code, drüben eingelöst). */
  async jumpToLeagueHub(path = ''): Promise<void> {
    const base = this.leagueHubUrl;
    if (base) await this.jumpTo(base, path);
  }

  /** Adresse von ClubHub zu diesem RookHub, oder `null`. */
  get clubHubUrl(): string | null { return clubHubUrl(); }

  /** Springt nach ClubHub (Einmal-Code wie bei LeagueHub; ClubHub löst ihn beim Start ein). */
  async jumpToClubHub(path = ''): Promise<void> {
    const base = this.clubHubUrl;
    if (base) await this.jumpTo(base, path);
  }

  /** Der Rückweg: RookHub zu diesem LeagueHub, oder `null`. */
  get rookHubUrl(): string | null { return rookHubUrlForLeagueHub(); }

  /** Springt von LeagueHub nach RookHub (Einmal-Code, drüben eingelöst — z. B. auf eine eben abgelegte Partie).
   *  `newTab` (0.969.1): in einem neuen Tab statt in diesem — fuer Strg+Klick/Mittelklick, siehe {@link wantsNewTab}. */
  async jumpToRookHub(path = '', newTab = false): Promise<void> {
    const base = this.rookHubUrl;
    if (base) await this.jumpTo(base, path, newTab);
  }

  /** RookHub zu dieser Oberflaeche (dort liegt das Konto), oder `null` — auf RookHub selbst und ohne bekannte Adresse. */
  get accountHomeUrl(): string | null { return accountHomeUrl(); }

  /** Springt von KidHub, LeagueHub, ClubHub oder der Turnierseite nach RookHub (Einmal-Code wie oben) — z. B. zur
   *  Karte „Konto loeschen", die es nur dort gibt (Codereview UX-023), oder in einem neuen Tab zum Analyseraum (ClubHub,
   *  1.085.0: die Anwesenheitsliste bleibt offen). */
  async jumpToAccountHome(path = '', newTab = false): Promise<void> {
    const base = this.accountHomeUrl;
    if (base) await this.jumpTo(base, path, newTab);
  }

  /** Neue Adresse DIESER Oberflaeche, solange man noch auf ihrer alten ist (Umzugshinweis) — sonst `null`. */
  get movedUrl(): string | null { return movedSiteUrl(this.origin); }

  /**
   * Von der alten Adresse einer Oberflaeche auf ihre neue, auf dieselbe Seite (Umzugshinweis). Von anderswo (Vorschau
   * auf Dev) ohne Anmeldung: ein Code dieser Instanz gehoert nicht in eine Adresse einer anderen. Eine Prod-Adresse,
   * die (noch) nicht umgezogen ist, springt gar nicht.
   *
   * `prepare` gibt der neuen Adresse etwas mit, das nur hier liegt (KidHub: Spielstand). Es laeuft nur beim echten Umzug,
   * nie in der Vorschau; wirft es, wird nicht gesprungen. Sprache und Design gehen immer mit. Der Rueckweg der Anmeldung stellt Parameter und Anker wieder her.
   * `surface`: diese Oberflaeche, wo der Host sie nicht verraet (Vorschau auf localhost).
   */
  async jumpToNewAddress(path = location.pathname + location.search + location.hash,
    { prepare, surface }: { prepare?: PrepareTarget; surface?: Surface } = {}): Promise<void> {
    const moved = this.movedUrl;
    if (moved) {
      const target = new URL(moved + path);
      carryPreferences(target);
      await prepare?.(target);
      await this.jumpWithCode(target.href, url => this.go(url));
    } else if (!isProdSite(this.origin)) {
      this.go(ORG_SITE_URLS[surfaceOf(new URL(this.origin).hostname) ?? surface ?? 'rookhub'] + '/');
    }
  }

  private async jumpTo(base: string, path: string, newTab = false): Promise<void> {
    const target = `${base}/${path}`.replace(/([^:]\/)\/+/g, '$1');
    // Der neue Tab muss JETZT aufgehen, noch im Klick: nach dem Warten auf den Einmal-Code haelt der Browser
    // `window.open` fuer ein ungebetenes Fenster und sperrt es. Er startet leer und bekommt die Adresse nachgereicht.
    const tab = newTab ? this.openTab() : null;
    await this.jumpWithCode(target, url => tab ? this.goInTab(tab, url) : this.go(url));
  }

  private async jumpWithCode(target: string, go: (url: string) => void): Promise<void> {

    if (!this.auth.isLoggedIn) { go(target); return; }
    const user = this.auth.currentUser;
    const source = crossSiteKey(this.origin, new URL(target, this.origin).origin, user?.impersonating);
    if (source) {
      const url = new URL(target);
      if (user?.impersonating) url.searchParams.set(HandoffService.SourceImpersonationParam, source);
      else {
        url.searchParams.set(HandoffService.SourceParam, source);
        if (user) url.searchParams.set(HandoffService.AccountParam, String(user.userId));
      }
      go(url.href);
      return;
    }
    // Waehrend einer Impersonation (Token-Merkmal, wie es auch der Server prueft — F1-005) traegt der Code sie mit:
    // drueben entsteht wieder eine Impersonation mit der Restzeit, keine gewoehnliche Anmeldung (A1-001, 1.074.0).
    const param = this.auth.currentUser?.impersonating ? HandoffService.ImpersonationParam : HandoffService.Param;
    try {
      const res = await firstValueFrom(this.http.post<{ code: string }>('/api/auth/handoff', {}));
      const sep = target.includes('?') ? '&' : '?';
      go(`${target}${sep}${param}=${encodeURIComponent(res.code)}`);
    } catch {
      // Kein Code zu bekommen ist kein Grund, den Sprung zu verweigern — drueben steht dann
      // die Anmeldemaske, und das ist immer noch besser als ein toter Knopf.
      go(target);
    }
  }

  /** Die eigentliche Navigation — eine eigene Methode, damit die Specs den Seitenwechsel abfangen koennen. */
  private go(url: string): void { location.href = url; }

  /** Zwischenschritt der Uebergabe — ersetzt den Verlaufseintrag, „Zurueck“ soll nicht in der Rueckfrage landen. */
  private hop(url: string): void { location.replace(url); }

  /** Eigene Herkunft (Specs). */
  private get origin(): string { return location.origin; }
  private get referrer(): string { return document.referrer; }

  /** Ein leerer neuer Tab (`null`, wenn der Browser ihn verweigert — dann geht der Sprung in diesem Tab). */
  private openTab(): Window | null {
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;               // die Zielseite soll diesen Tab nicht steuern koennen
    return tab;
  }

  private goInTab(tab: Window, url: string): void { tab.location.href = url; }

  /**
   * Erfuellt, sobald die Start-Uebernahme ({@link consumeIncoming}) fertig ist — sofort, wenn keine laeuft. Wird nie
   * verworfen. Die Guards warten darauf ueber {@link HandoffReady} (ohne diesen Dienst und seine Abhaengigkeiten).
   */
  get ready(): Promise<void> { return this.readyState.settled(Number.POSITIVE_INFINITY); }

  /**
   * Loest einen mitgebrachten Code ein (beim App-Start aufzurufen) und raeumt ihn aus der URL —
   * er ist verbraucht, und im Verlauf hat er nichts verloren. `true`, wenn dadurch eine Anmeldung
   * entstanden ist.
   *
   * <p>Solange das laeuft, ist es in {@link HandoffReady} vermerkt — SYNCHRON, noch bevor die erste Navigation
   * startet (die Wurzelkomponente ruft das aus `ngOnInit`, der Router navigiert erst danach): der authGuard wartet
   * darauf, statt einen Gast mit geteilter Anmeldung auf die Maske zu schicken (Fund 2026-11-28, LeagueHub).</p>
   */
  consumeIncoming(): Promise<boolean> {
    const run = this.runConsumeIncoming();
    this.readyState.track(run);
    return run;
  }

  private async runConsumeIncoming(): Promise<boolean> {
    this.watchAdoptedSession();
    rememberRookHubHome(document.referrer);
    const signingOut = this.signOutHere(new URL(location.href));
    if (signingOut) return signingOut;
    const crossing = this.crossSite(new URL(location.href));
    if (crossing) return crossing;
    this.showOtherAccount();
    const pending = this.takePending();
    const verifier = pending?.verifier ?? null;
    const url = new URL(location.href);
    const code = url.searchParams.get(HandoffService.Param);
    const impCode = url.searchParams.get(HandoffService.ImpersonationParam);
    // Hier, vor der Startnavigation, steht noch die aufgerufene Adresse da — siehe leaveGuestStart.
    const startedAtRoot = url.pathname === '/';

    if (code || impCode) {
      url.searchParams.delete(HandoffService.Param);
      url.searchParams.delete(HandoffService.ImpersonationParam);
      history.replaceState({}, '', url.pathname + (url.search || '') + url.hash);
    }

    if (impCode) {
      if (await this.takeOverImpersonation(impCode, verifier)) {
        this.leaveLoginMask();
        if (startedAtRoot) this.leaveGuestStart();
        return true;
      }
      // Nicht still weitermachen: der Admin hielte sich sonst fuer den Nutzer, den er ansehen wollte.
      this.say('app.handoff.impersonationFailed', {});
    }

    if (this.auth.isLoggedIn) {                  // schon angemeldet: Code einfach verfallen lassen
      void this.verifyAdoptedSession().then(() => this.tellOtherAccount());
      return false;
    }

    if (code) {
      try {
        const res = await firstValueFrom(
          this.http.post<AuthResponse>(HandoffService.ExchangeUrl, verifier ? { code, verifier } : { code }));
        // Der Tausch legt — wo eingerichtet — auch das geteilte Cookie an. Nur wenn es danach
        // wirklich steht, haengt diese Anmeldung an ihm: ohne Elterndomaene (localhost, Dev ueber
        // HTTP) antwortet der Abgleich immer 204, und das hiesse sonst „abmelden".
        const shared = await this.fetchSharedSession();
        this.auth.adoptSession(shared?.userId === res.userId ? { ...res, adopted: true } : res);
        if (verifier) this.rememberMove(pending?.source);
        this.leaveLoginMask();
        if (startedAtRoot) this.leaveGuestStart();
        return true;
      } catch {
        return false;                            // abgelaufen/verbraucht → Anmeldemaske
      }
    }

    return this.adoptSharedSession(startedAtRoot);
  }

  /**
   * Die beiden Zwischenschritte eines Sprungs ueber die Domaingrenze (siehe Klassenkommentar). `null` = nichts davon
   * (der gewoehnliche Start geht weiter) — SYNCHRON entschieden, damit die Parameter vor der ersten Navigation weg sind.
   */
  private crossSite(url: URL): Promise<boolean> | null {
    const P = HandoffService;
    const targetKey = url.searchParams.get(P.TargetParam);
    const challenge = url.searchParams.get(P.ChallengeParam);
    const impSource = url.searchParams.get(P.SourceImpersonationParam);
    const sourceKey = impSource ?? url.searchParams.get(P.SourceParam);
    if (targetKey === null && challenge === null && sourceKey === null) return null;
    this.sourceAccount = impSource ? null : url.searchParams.get(P.AccountParam);

    for (const p of [P.TargetParam, P.ChallengeParam, P.SourceParam, P.SourceImpersonationParam, P.AccountParam]) url.searchParams.delete(p);
    history.replaceState({}, '', url.pathname + url.search + url.hash);

    const target = crossSiteUrl(targetKey);
    if (target && challenge && /^[A-Za-z0-9_-]{43}$/.test(challenge) && crossSiteKey(this.origin, target, true))
      return this.answerCrossSite(target, challenge);
    const source = crossSiteUrl(sourceKey);
    // Schon angemeldet: nichts abholen — ausser eine Impersonation, die legt sich nur ueber diesen Tab.
    if (source && (impSource || !this.auth.isLoggedIn) && globalThis.crypto?.subtle) {
      const own = crossSiteKey(this.origin, source, !!impSource);
      const path = url.pathname + url.search + url.hash;
      if (own) return impSource ? this.askCrossSite(sourceKey!, own, path) : this.adoptOrAsk(sourceKey!, own, path);
    }
    return null;
  }

  /** Erst die geteilte Anmeldung der EIGENEN Domain: gibt es eine, gilt sie — der Tausch ersetzte sonst das Cookie ihres
   *  Kontos, und die uebrigen Oberflaechen dieser Domain wechselten beim naechsten Abgleich das Konto. */
  private async adoptOrAsk(sourceKey: string, ownKey: string, path: string): Promise<boolean> {
    if (await this.adoptSharedSession(path.split(/[?#]/)[0] === '/')) {
      this.tellOtherAccount();
      return true;
    }
    return this.askCrossSite(sourceKey, ownKey, path);
  }

  /** Mit dem Sprung kam die Konto-Id der Quelle, hier gilt ein anderes Konto: sagen statt still darin weiterarbeiten. */
  private tellOtherAccount(): void {
    const user = this.auth.currentUser;
    const source = this.sourceAccount;
    this.sourceAccount = null;
    if (!source || !/^\d+$/.test(source) || !user || user.impersonating || source === String(user.userId)) return;
    writeRaw(sessionStore(), HandoffService.OtherAccountKey, '1');
    this.showOtherAccount();
  }

  /** Erst nach einem Moment: die Turnierseite laedt nach der Uebernahme neu, die Meldung kommt dann beim zweiten Start. */
  private showOtherAccount(): void {
    if (readRaw(sessionStore(), HandoffService.OtherAccountKey) === null) return;
    const timer = setTimeout(() => {
      removeKey(sessionStore(), HandoffService.OtherAccountKey);
      const user = this.auth.currentUser;
      if (user) this.say('app.handoff.otherAccount', { name: user.username });
    }, 500);
    this.destroyRef.onDestroy(() => clearTimeout(timer));
  }

  private say(key: string, params: Record<string, string>, action?: { key: string; run: () => void }): void {
    try {
      // `get`, nicht `instant`: beim Start ist die Sprachdatei oft noch unterwegs (siehe `blockedNotice`).
      this.injector.get(TranslateService).get(key, params).pipe(take(1)).subscribe(text => {
        const ref = this.injector.get(SnackbarService).warn(text, { duration: 20_000, ...(action ? { action: action.key } : {}) });
        if (action) ref.onAction().subscribe(action.run);
      });
    } catch { /* ohne Uebersetzung/Snackbar (Specs) bleibt es still */ }
  }

  /** Die Anmeldung kam mit dem Umzug von der alten Adresse DIESER Oberflaeche — dort besteht sie weiter. */
  private rememberMove(sourceKey: string | undefined): void {
    const source = crossSiteUrl(sourceKey ?? null);
    if (source && movedSiteUrl(source, true) === this.origin) writeRaw(localStore(), HandoffService.MovedFromKey, sourceKey!);
  }

  /** Hier abgemeldet: die alte Adresse hat ihr eigenes Token und Cookie, die das Abmelden hier nicht erreicht. */
  private offerSignOutThere(): void {
    const key = readRaw(localStore(), HandoffService.MovedFromKey);
    removeKey(localStore(), HandoffService.MovedFromKey);
    const old = crossSiteUrl(key);
    if (!old || movedSiteUrl(old, true) !== this.origin) return;
    this.say('app.moved.stillSignedIn', { address: new URL(old).hostname },
      { key: 'app.moved.signOutThere', run: () => this.go(`${old}/?${HandoffService.SignOutParam}=1`) });
  }

  /** Die Gegenseite: abmelden — nur wenn der Klick von einer unserer Adressen kam, sonst meldete jeder fremde Link ab. */
  private signOutHere(url: URL): Promise<boolean> | null {
    if (!url.searchParams.has(HandoffService.SignOutParam)) return null;
    url.searchParams.delete(HandoffService.SignOutParam);
    history.replaceState({}, '', url.pathname + url.search + url.hash);
    let from = '';
    try { from = new URL(this.referrer).origin; } catch { /* keine Herkunft */ }
    if (!crossSiteKey(from, this.origin)) return null;
    if (this.auth.isLoggedIn) {
      this.auth.logout();
      return Promise.resolve(false);
    }
    return this.auth.flushSessionEnd().then(() => false);      // nur das geteilte Cookie
  }

  /** Ziel → Quelle: Pruefwert merken und mit dessen Hash nach einem Code fragen. */
  private async askCrossSite(sourceKey: string, ownKey: string, path: string): Promise<boolean> {
    const source = crossSiteUrl(sourceKey);
    const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const verifier = b64(crypto.getRandomValues(new Uint8Array(32)));
    try {
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      sessionStorage.setItem(HandoffService.PendingKey, JSON.stringify({ verifier, path, source: sourceKey, at: Date.now() }));
      this.hop(`${source}/?${HandoffService.TargetParam}=${ownKey}&${HandoffService.ChallengeParam}=${b64(new Uint8Array(hash))}`);
    } catch { return false; }                    // kein Speicher: ohne Anmeldung weiter
    return this.hopping();
  }

  /** Quelle → Ziel: an den Hash gebundener Code — oder die Auskunft, dass hier niemand angemeldet ist. */
  private async answerCrossSite(target: string, challenge: string): Promise<boolean> {
    let query = `${HandoffService.NoCodeParam}=1`;
    // Innerhalb einer Domain reist so nur eine Impersonation; ist sie inzwischen zu Ende, gibt es keinen Code.
    if (this.auth.isLoggedIn && (this.auth.currentUser?.impersonating || crossSiteKey(this.origin, target))) {
      const param = this.auth.currentUser?.impersonating ? HandoffService.ImpersonationParam : HandoffService.Param;
      try {
        const res = await firstValueFrom(this.http.post<{ code: string }>('/api/auth/handoff', { challenge }));
        query = `${param}=${encodeURIComponent(res.code)}`;
      } catch { /* kein Code: das Ziel zeigt seine oeffentliche Seite bzw. die Anmeldung */ }
    }
    this.hop(`${target}/?${query}`);
    return this.hopping();
  }

  private hopping(): Promise<boolean> {
    this.leaving = true;
    return new Promise(r => setTimeout(() => r(false), HandoffService.HopMs));
  }

  /**
   * Zurueck von der Quelle: Pruefwert holen (und wegwerfen) und die Adresse wiederherstellen, auf die der Sprung wollte —
   * samt dem Code, den der Start gleich einloest. `null` = es lief keine Rueckfrage.
   */
  private takePending(): { verifier: string; source?: string } | null {
    const url = new URL(location.href);
    const P = HandoffService;
    const answered = [P.Param, P.ImpersonationParam, P.NoCodeParam].filter(p => url.searchParams.has(p));
    if (!answered.length) return null;
    let pending: { verifier: string; path: string; source?: string; at: number } | null = null;
    try {
      pending = JSON.parse(sessionStorage.getItem(P.PendingKey) ?? 'null');
      sessionStorage.removeItem(P.PendingKey);
    } catch { /* unlesbar: wie keine Rueckfrage */ }
    const back = new URL(url.origin + (pending?.path ?? url.pathname + url.search + url.hash));
    for (const p of answered) if (p !== P.NoCodeParam) back.searchParams.set(p, url.searchParams.get(p)!);
    back.searchParams.delete(P.NoCodeParam);
    history.replaceState({}, '', back.href);
    return pending && Date.now() - pending.at < P.PendingMs ? pending : null;
  }

  /**
   * Setzt eine Impersonation fort, die mit einem Sprung kam (1.074.0) — auch wenn hier schon jemand angemeldet ist:
   * sie gilt nur in diesem Tab und ueberlagert dessen Anmeldung, ohne sie zu ersetzen (siehe
   * {@link AuthService.adoptTabImpersonation}). `true`, wenn sie jetzt laeuft.
   *
   * <p>Laeuft in diesem Tab schon eine Impersonation desselben Kontos (Ruecksprung nach RookHub, wo sie im localStorage
   * noch steht), bleibt alles, wie es ist — samt Admin-Sicherung, kein zweiter Stand, kein Konten-Mix. Eine Antwort ohne
   * Impersonation wird nicht uebernommen: ein Impersonations-Sprung ergibt nie eine gewoehnliche Anmeldung.</p>
   */
  private async takeOverImpersonation(code: string, verifier: string | null): Promise<boolean> {
    const current = this.auth.currentUser;
    try {
      const res = await firstValueFrom(this.http.post<AuthResponse>(
        HandoffService.ExchangeUrl, verifier ? { code, verifier } : { code }));
      if (!res?.impersonating) return false;
      // Hier laeuft dieselbe Impersonation schon (RookHub: localStorage samt Admin-Sicherung) — die gilt weiter, das
      // eben ausgestellte Token wird verworfen (es laeuft ohnehin nur die Restzeit).
      if (current?.impersonating && !current.tabScoped && current.userId === res.userId) return true;
      this.auth.adoptTabImpersonation(res);
      return true;
    } catch {
      return false;                              // abgelaufen/verbraucht/fremder Browser → wie ohne Code weiter
    }
  }

  /**
   * Ohne Code: besteht auf der Schwesterseite schon eine Anmeldung? Nachweis ist das Cookie auf
   * der gemeinsamen Elterndomaene — es ist <c>HttpOnly</c>, hier also nicht lesbar; nur der Server
   * kann sagen, ob es taugt. „Keine" ist der Normalfall (nicht angemeldet, oder es gibt gar keine
   * gemeinsame Domaene) und bleibt deshalb still: der Server antwortet dann 204 ohne Rumpf, eine
   * aeltere API noch mit 401 — beides endet hier in `false`.
   *
   * <p>Pfad `rh-session` statt `session` (Codereview N6-001): das Cookie traegt seitdem genau diesen
   * Pfad und geht nicht mehr an JEDEN `/api/auth/*`-Aufruf der uebrigen Hosts unter der Elterndomaene
   * (Cal.com, RCT, Lernkompass …). Eine API ohne den neuen Pfad antwortet 404 — endet hier ebenfalls
   * in `false`.</p>
   *
   * @param startedAtRoot die App startete auf „/“ (nur aus {@link consumeIncoming}) — siehe {@link leaveGuestStart}.
   */
  async adoptSharedSession(startedAtRoot = false): Promise<boolean> {
    if (this.auth.isLoggedIn) return false;
    // Ein Abmelden ohne Netz hat die geteilte Anmeldung noch nicht beendet: erst nachholen, NICHT
    // uebernehmen — sonst meldete dieser Start genau die Anmeldung wieder an, die eben beendet wurde,
    // womoeglich fuer den naechsten Nutzer am Geraet (Codereview F1-004).
    if (this.auth.sessionEndPending) {
      await this.auth.flushSessionEnd();
      return false;
    }
    try {
      const res = await firstValueFrom(this.http.post<AuthResponse | null>(HandoffService.SharedSessionUrl, {}));
      if (!res) return false;
      this.auth.adoptSession({ ...res, adopted: true });
      this.leaveLoginMask();
      if (startedAtRoot) this.leaveGuestStart();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Gleicht eine UEBERNOMMENE Anmeldung mit der geteilten ab — beim Start und beim Zurueckkehren in
   * den Tab. `true`, wenn sich dadurch die Anmeldung geaendert hat.
   *
   * <p>Ohne diesen Abgleich erreichte ein Abmelden die anderen Oberflaechen nie: sie fragen das Cookie
   * nur, solange sie NICHT angemeldet sind, und behielten ihr eigenes Token bis zu 30 Tage. Eine
   * Lehrerin meldete sich am Vereins-PC in RookHub ab, KidHub blieb als sie angemeldet — die naechsten
   * Kinder spielten in ihrem Konto.</p>
   *
   * <ul>
   *   <li>204 (Cookie weg oder entwertet): lokal abmelden.</li>
   *   <li>Cookie eines ANDEREN Kontos (inzwischen hat sich dort jemand anderes angemeldet): dessen
   *       Anmeldung uebernehmen, wie es ein frischer Start auch taete — vorher aber lokal aufraeumen
   *       wie beim Abmelden (`AuthService.switchToSharedSession`), sonst erbte das neue Konto
   *       Offline-Inhalte und Endless-Laeufe des vorigen. Nicht abmelden — das loeschte das Cookie
   *       des anderen gleich mit.</li>
   *   <li>Keine Antwort (offline, 429, Server weg): nichts tun, die Anmeldung gilt weiter.</li>
   * </ul>
   * <p>Eine selbst angemeldete Sitzung (ohne `adopted`) fragt gar nicht erst.</p>
   */
  async verifyAdoptedSession(): Promise<boolean> {
    return await this.checkAdopted() === 'changed';
  }

  /** Steht fest, wer hier angemeldet ist? Bei einer uebernommenen Anmeldung erst nach dem Abgleich mit dem Cookie (ein
   *  schon laufender zaehlt mit); `false` = keine Antwort. Fuer alles, was sich im Konto nicht zuruecknehmen laesst. */
  async sessionConfirmed(): Promise<boolean> {
    return await this.checkAdopted() !== 'unknown';
  }

  private checkAdopted(): Promise<'same' | 'changed' | 'unknown'> {
    return this.checking ??= this.runCheck().finally(() => { this.checking = null; });
  }

  private async runCheck(): Promise<'same' | 'changed' | 'unknown'> {
    const user = this.auth.currentUser;
    if (!user?.adopted) return 'same';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'unknown';
    this.lastCheck = Date.now();
    const res = await this.fetchSharedSession();
    if (res === undefined || this.auth.currentUser?.token !== user.token) return 'unknown'; // inzwischen umgemeldet
    if (res === null) {
      this.auth.logout();
      return 'changed';
    }
    if (res.userId === user.userId) return 'same';
    this.auth.switchToSharedSession(res);
    void this.router.navigateByUrl('/');
    return 'changed';
  }

  /** Die Anmeldung hinter dem geteilten Cookie: `null` bei 204 (keins, oder es taugt nicht mehr),
   *  `undefined`, wenn keine brauchbare Antwort kam (offline, 429, Server weg, aeltere API mit 401). */
  private async fetchSharedSession(): Promise<AuthResponse | null | undefined> {
    try {
      return await firstValueFrom(this.http.post<AuthResponse | null>(HandoffService.SharedSessionUrl, {}));
    } catch {
      return undefined;
    }
  }

  /** Abgleich beim Zurueckkehren in den Tab oder ins Fenster — einmal je App eingerichtet, beim Abbau
   *  wieder entfernt. `focus` zusaetzlich zu `visibilitychange`: zwei nebeneinander offene Fenster
   *  bleiben beide sichtbar, der Wechsel zwischen ihnen loest nur `focus` aus. Beide zusammen (Tab
   *  anklicken) fragen dank Mindestabstand nur einmal. */
  private watchAdoptedSession(): void {
    if (this.watching || typeof document === 'undefined') return;
    this.watching = true;
    let signedIn = false;
    this.auth.currentUser$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(user => {
      if (signedIn && !user) this.offerSignOutThere();
      signedIn = !!user;
    });
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - this.lastCheck < HandoffService.RecheckGapMs) return;
      void this.verifyAdoptedSession();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    this.destroyRef.onDestroy(() => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    });
  }

  /**
   * Steht die Anmeldemaske gerade an — oder ist eine Navigation dorthin noch unterwegs? Dann das Ruecksprungziel
   * (`returnUrl`, ungeprueft, ggf. `null`), sonst `undefined`.
   *
   * <p>Die laufende Navigation zaehlt ZUERST (Fund 2026-11-28, LeagueHub): der Router setzt die Adresszeile erst am
   * Navigationsende, waehrend der Login-Chunk noch laedt steht dort die vorige Adresse. Nur `location` zu pruefen
   * liess den Nutzer angemeldet vor der Maske sitzen.</p>
   */
  loginMaskReturnUrl(): string | null | undefined {
    const nav = this.router.currentNavigation();
    const pending: UrlTree | undefined = nav ? (nav.finalUrl ?? nav.extractedUrl) : undefined;
    if (pending) {
      const path = this.router.serializeUrl(pending).split(/[?#]/)[0];
      return path.endsWith('/login') ? (pending.queryParams['returnUrl'] ?? null) : undefined;
    }
    const url = new URL(location.href);
    return url.pathname.endsWith('/login') ? url.searchParams.get('returnUrl') : undefined;
  }

  /**
   * Holt den Nutzer aus der Anmeldemaske heraus, falls er dort inzwischen gelandet ist — oder gerade dorthin
   * unterwegs ist (siehe {@link loginMaskReturnUrl}).
   *
   * <p>Der Aufruf hier laeuft aus dem `ngOnInit` der Wurzelkomponente und ist ASYNCHRON — die
   * erste Router-Navigation startet direkt danach, also BEVOR die Anmeldung steht. Der authGuard
   * sieht dann „nicht angemeldet" und schickt auf `/login?returnUrl=…`. Kurz darauf gelingt die
   * Uebernahme, aber niemand navigiert zurueck: der Nutzer sitzt angemeldet vor dem
   * Anmeldeformular. Betrifft beide Wege — den Einmal-Code UND die geteilte Anmeldung.</p>
   *
   * <p>Das Ziel prueft {@link sanitizeReturnUrl}, dieselbe Regel wie die Maske selbst (F1-016): bisher reichte hier
   * ein fuehrender Schraegstrich, `//host` und `scheme://…` kamen durch. Rueckfall `/`, nicht `/dashboard` —
   * die Turnierseite, KidHub und LeagueHub haben kein Dashboard.</p>
   */
  private leaveLoginMask(): void {
    const returnUrl = this.loginMaskReturnUrl();
    if (returnUrl === undefined) return;
    void this.router.navigateByUrl(sanitizeReturnUrl(returnUrl, '/'));
  }

  /**
   * Loest die Startadresse neu auf, wenn sie den Nutzer eben noch als Gast auf {@link GUEST_START_URL}
   * geschickt hat.
   *
   * <p>Dasselbe Rennen wie bei {@link leaveLoginMask}: „/“ fuehrt Angemeldete aufs Dashboard, Gaeste zu
   * den Puzzles (UX-025), und die Umleitung fragt `isLoggedIn`, BEVOR die Uebernahme steht. Wer mit einer
   * geteilten Anmeldung oder einem Einmal-Code auf „/“ kommt, saesse sonst angemeldet bei den Puzzles statt
   * auf dem Dashboard (vorher fing ihn der authGuard des Dashboards ab und leaveLoginMask brachte ihn
   * zurueck). Massgeblich ist das Ziel einer noch laufenden Navigation — der Menue-Guard der Puzzles fragt
   * selbst den Server, die Uebernahme kann also mittendrin fertig werden —, sonst die aktuelle Adresse. Nur
   * wenn das noch der Gast-Einstieg ist: wer inzwischen weitergeklickt hat, wird nicht weggerissen. Die
   * Schwesterseiten haben keine /puzzles-Route (das Praefix gehoert dort der Link-Vorschau).</p>
   */
  private leaveGuestStart(): void {
    const target = this.router.currentNavigation()?.finalUrl ?? this.router.parseUrl(this.router.url);
    if (this.router.serializeUrl(target).split(/[?#]/)[0] !== GUEST_START_URL) return;
    void this.router.navigateByUrl('/');
  }
}
