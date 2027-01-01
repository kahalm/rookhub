import { HandoffService } from './core/handoff.service';
import { Component, OnInit, HostBinding, HostListener, DestroyRef, inject, ChangeDetectionStrategy } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { A11yModule } from '@angular/cdk/a11y';
import { RouterOutlet, RouterLink, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MatIconModule, MatIconRegistry } from '@angular/material/icon';
import { DomSanitizer } from '@angular/platform-browser';
import { NavbarComponent } from './shell/navbar.component';
import { MovedBannerComponent } from './shared/moved-banner/moved-banner.component';
import { DISCORD_SVG } from './core/community';
import { ImpersonationBannerComponent } from './shared/impersonation-banner/impersonation-banner.component';
import { PresentBarComponent } from './shared/present/present-bar.component';
import { PRESENT_PATH, PresentService } from './shared/present/present.service';
import { ShortcutService } from './shared/shortcuts/shortcut.service';
import { AppFooterComponent } from './shared/app-footer/app-footer.component';
import { LocaleService } from './core/locale.service';
import { AuthService } from './core/auth.service';
import { MenuService } from './core/menu.service';
import { DiscordLinkService } from './core/discord-link.service';
import { OfflineQueueService } from './core/offline-queue.service';
import { FullscreenOverlayService } from './shared/fullscreen/fullscreen-overlay.service';
import { OfflinePrefetchService } from './shell/offline-prefetch.service';
import { PwaInstallService } from './core/pwa-install.service';
import { ClientLogService } from './core/client-log.service';
import { AppUpdateService } from './core/app-update.service';
import { ConnectivityService, ConnectivityProblem } from './core/connectivity.service';
import { ServerRestartService } from './core/server-restart.service';
import { ServerRestartBannerComponent } from './shared/server-restart-banner/server-restart-banner.component';
import { SnackbarService } from './core/snackbar.service';
import { StockfishService } from './features/puzzles/stockfish.service';
import { AnalysisEngineService } from './features/analysis/analysis-engine.service';
import { ThemeService } from './core/theme.service';
import {
  exitFullscreen, isFullscreen, onFullscreenChange,
} from './shared/fullscreen/fullscreen.util';
import { environment } from '../environments/environment';
import { APK_VERSION } from '../environments/changelog';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink, NavbarComponent, TranslatePipe, A11yModule, MatIconModule, AppFooterComponent, ImpersonationBannerComponent, ServerRestartBannerComponent, MovedBannerComponent, PresentBarComponent],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (showApkUpdate) {
      <div class="apk-banner">
        <span>{{ 'app.apkUpdate.banner' | translate }}</span>
        <a routerLink="/install" (click)="dismissApkUpdate()">{{ 'app.apkUpdate.install' | translate }}</a>
        <button class="apk-dismiss" (click)="dismissApkUpdate()" [attr.aria-label]="'common.close' | translate">&times;</button>
      </div>
    }
    <app-server-restart-banner />
    @if (connBanner(); as connProblem) {
      <div class="conn-banner" [class.conn-offline]="connProblem === 'offline'">
        <div class="conn-row">
          <span class="conn-icon" aria-hidden="true">{{ connProblem === 'offline' ? '&#x1F4F4;' : '&#x26A0;&#xFE0F;' }}</span>
          <span>{{ 'app.connectivity.' + connProblem | translate }}</span>
          <button class="conn-btn" (click)="showConnDetails = !showConnDetails">{{ 'app.connectivity.details' | translate }}</button>
          @if (connProblem === 'unreachable') {
            <button class="conn-btn" (click)="connectivity.checkNow()">{{ 'app.connectivity.retry' | translate }}</button>
          }
        </div>
        @if (showConnDetails) {
          <div class="conn-details">
            @if (connProblem === 'offline') {
              <p>{{ 'app.connectivity.offlineInfo' | translate }}</p>
            } @else {
              <p>{{ 'app.connectivity.hintsTitle' | translate }}</p>
              <ul>
                <li>{{ 'app.connectivity.hint1' | translate }}</li>
                <li>{{ 'app.connectivity.hint2' | translate:{ host } }}</li>
                <li>{{ 'app.connectivity.hint3' | translate }}</li>
                <li>{{ 'app.connectivity.hint4' | translate }}</li>
              </ul>
            }
          </div>
        }
      </div>
    }
    <app-impersonation-banner />
    @if (showMoved()) { <app-moved-banner /> }
    <app-navbar (changelogClick)="footer.openChangelog()" (quickstartClick)="showQuickstart = true" (shortcutsClick)="shortcuts.open()" (presentClick)="present.open()" />
    @if (appFullscreen) {
      <!-- Im App-Vollbild sind Navbar + Fußzeile ausgeblendet (maximaler Platz fürs Brett) —
           dieser schwebende Knopf ist neben Esc der Weg zurück. -->
      <button class="app-fs-exit" (click)="exitAppFullscreen()"
              [attr.title]="'nav.fullscreenExit' | translate"
              [attr.aria-label]="'nav.fullscreenExit' | translate">
        <mat-icon>fullscreen_exit</mat-icon>
      </button>
    }
    @defer (when !!present.link()) { @if (present.link()) { <app-present-bar /> } }
    <main><router-outlet (activate)="setPage($event)" (deactivate)="setPage(null)" /></main>
    <app-footer #footer />
    @if (showQuickstart) {
      <div class="changelog-overlay" (click)="showQuickstart = false">
        <div class="changelog-content quickstart-content rh-scroll-hint" (click)="$event.stopPropagation()"
             role="dialog" aria-modal="true" [attr.aria-label]="'app.quickstartTitle' | translate" cdkTrapFocus>
          <div class="changelog-header">
            <h3>{{ 'app.quickstartTitle' | translate }}</h3>
            <button (click)="showQuickstart = false" [attr.aria-label]="'common.close' | translate" cdkFocusInitial>&times;</button>
          </div>
          @for (item of quickstartItems; track item.key) {
            <a class="qs-item" [routerLink]="item.link" (click)="showQuickstart = false">
              <mat-icon class="qs-icon" aria-hidden="true">{{ item.icon }}</mat-icon>
              <div>
                <strong>{{ 'app.qs.' + item.key + 'Title' | translate }}</strong><br>
                <span class="qs-desc">{{ 'app.qs.' + item.key + 'Desc' | translate }}</span>
              </div>
            </a>
          }
        </div>
      </div>
    }
  `,
  styles: [`
    /* Spalte über die ganze Fensterhöhe, der Inhalt nimmt den Rest: so sitzt die Fußzeile auch unter kurzen Seiten
       am unteren Rand statt mitten im Bild (UI-Review footer-short). */
    :host { display: flex; flex-direction: column; min-height: 100vh; min-height: 100dvh; }
    main { flex: 1 0 auto; }
    .apk-banner {
      display: flex; align-items: center; justify-content: center; gap: 12px; flex-wrap: wrap;
      background: #e65100; color: #fff; padding: 6px 14px; font-size: 0.85rem; font-weight: 500;
      position: sticky; top: 0; z-index: 1100;
    }
    .apk-banner a { color: #fff; font-weight: 700; text-decoration: underline; }
    .apk-banner a:hover { opacity: 0.85; }
    .apk-dismiss {
      background: rgba(255,255,255,0.18); color: #fff; border: 1px solid rgba(255,255,255,0.5);
      border-radius: 4px; padding: 3px 10px; cursor: pointer; font: inherit; font-weight: 600;
    }
    .apk-dismiss:hover { background: rgba(255,255,255,0.3); }
    .conn-banner {
      background: #e65100; color: #fff; padding: 6px 14px; font-size: 0.85rem; font-weight: 500;
      position: sticky; top: 0; z-index: 1100;
    }
    .conn-banner.conn-offline { background: #455a64; }
    .conn-row { display: flex; align-items: center; justify-content: center; gap: 12px; flex-wrap: wrap; }
    .conn-btn {
      background: rgba(255,255,255,0.18); color: #fff; border: 1px solid rgba(255,255,255,0.5);
      border-radius: 4px; padding: 3px 10px; cursor: pointer; font: inherit; font-weight: 600;
    }
    .conn-btn:hover { background: rgba(255,255,255,0.3); }
    .conn-details { max-width: 640px; margin: 6px auto 2px; font-weight: 400; text-align: left; }
    .conn-details p { margin: 4px 0; }
    .conn-details ul { margin: 4px 0 4px 18px; padding: 0; }
    .conn-details li { margin-bottom: 3px; }
    /* App-Vollbild: Kopf- und Fußleiste weg, der Inhalt (v. a. das Brett) bekommt den ganzen
       Schirm. Gesteuert über die Host-Klasse (JS-Flag), nicht über :root:fullscreen — so zählt
       ein einzelnes Brett im Vollbild nicht mit. */
    :host(.app-fullscreen) app-navbar,
    /* Die Fusszeile ist eine eigene Komponente (AppFooterComponent) — hier zaehlt ihr
       HOST-Element. Die Klasse .app-footer liegt in deren eigener, gekapselter Ansicht und
       waere von hier aus nicht erreichbar. */
    :host(.app-fullscreen) app-footer { display: none; }
    /* Höhe der Leiste „Präsentieren“, für Seiten, die ihr Brett an der Fensterhöhe messen. */
    @media (min-width: 769px) { :host(.presenting) { --present-room: 108px; } }
    /* Der Bildschirm fürs Publikum zeigt nur das Brett. */
    :host(.audience) app-navbar, :host(.audience) app-footer, :host(.audience) .apk-banner, :host(.audience) .conn-banner,
    :host(.audience) app-moved-banner, :host(.audience) app-impersonation-banner { display: none; }
    .app-fs-exit {
      position: fixed;
      top: 6px; right: 6px;
      z-index: 1000;
      width: 30px; height: 30px;
      display: grid; place-items: center;
      padding: 0; border: 0; border-radius: 6px;
      cursor: pointer;
      background: rgba(0, 0, 0, 0.35);
      color: #fff;
      opacity: 0.35;
      transition: opacity 0.12s ease-in-out;
    }
    .app-fs-exit:hover, .app-fs-exit:focus-visible { opacity: 1; background: rgba(0, 0, 0, 0.6); }
    .app-fs-exit mat-icon { font-size: 20px; width: 20px; height: 20px; }
    .changelog-overlay {
      position: fixed; inset: 0; background: rgba(0,0,0,0.5);
      display: flex; align-items: center; justify-content: center; z-index: 1000;
    }
    .changelog-content {
      /* d12-rk-changelog-dunkel-im-hellen-design: Dialogfläche aus Tokens (DESIGN 3.1/5.6), hell und dunkel */
      background-color: var(--mat-sys-surface-container-high); color: var(--mat-sys-on-surface);
      border: 1px solid var(--mat-sys-outline-variant); border-radius: 28px; padding: 24px;
      box-sizing: border-box; width: min(94vw, 550px); max-height: 80vh; overflow-y: auto;
    }
    .changelog-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
    .changelog-header h3 { margin: 0; color: inherit; }
    .changelog-header button {
      background: none; border: none; color: var(--mat-sys-on-surface-variant); font-size: 1.5rem; cursor: pointer;
    }
    .changelog-header button:hover { color: inherit; }
    .changelog-entry { margin-bottom: 12px; }
    .changelog-date { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-size: 0.85rem; margin-left: 8px; }
    .changelog-entry ul { margin: 4px 0 0 20px; padding: 0; }
    .changelog-entry li { font-size: 0.85rem; margin-bottom: 2px; }
    /* Jeder Eintrag ist ein Link direkt in den Modus — der Schnellstart erscheint nach der
       Registrierung, da ist „wo klicke ich jetzt?" die eigentliche Frage. */
    .qs-item {
      display: flex; gap: 12px; align-items: flex-start; margin-bottom: 6px;
      color: inherit; text-decoration: none;
      padding: 8px 10px; margin-left: -10px; margin-right: -10px;
      border-radius: 6px; border: 1px solid transparent;
    }
    .qs-item:hover, .qs-item:focus-visible {
      background: color-mix(in srgb, currentColor 6%, transparent); border-color: color-mix(in srgb, currentColor 18%, transparent);
    }
    .qs-item:focus-visible { outline: 2px solid var(--rh-accent); outline-offset: 1px; }
    .qs-item strong, .qs-icon { color: var(--rh-accent); }
    .qs-icon { flex: none; }
    .qs-desc { font-size: 0.85rem; color: var(--mat-sys-on-surface-variant); }
  `]
})
export class AppComponent implements OnInit {
  private handoff = inject(HandoffService);
  /** Aufgerufene Adresse — für den Hinweis, welche Ausnahme im Werbeblocker einzutragen ist (zwei Prod-Adressen). */
  readonly host = location.hostname;

  // Version, Changelog-Overlay und die Fusszeilen-Links liegen in AppFooterComponent —
  // dieselbe Fusszeile benutzt auch die Turnierseite.
  showQuickstart = false;

  /**
   * Die Einträge des Schnellstarts — Titel/Beschreibung kommen aus `app.qs.<key>Title|Desc`.
   * Jeder Eintrag führt DIREKT in den Modus (der Schnellstart poppt nach der Registrierung auf,
   * dort hilft ein Link mehr als eine Beschreibung).
   *
   * `mate` zeigt auf den öffentlichen Kurs „Mate in 1/2/3" (Polgar 5334, Prod-Buch 340) und startet
   * ihn SEQUENZIELL — die Aufgaben stehen dort nach Schwierigkeit, das ist für Neulinge der
   * sinnvolle Einstieg. Die Buch-Id ist umgebungsabhängig: existiert sie nicht (Dev), zeigt der Solver
   * seinen Ladefehler (Gast: „nicht verfügbar") — die Route (`coursePlayGuard`) prüft nicht, ob es das Buch gibt.
   */
  /** Buch-Id des öffentlichen Kurses „Mate in 1/2/3" (Prod). Eine Stelle, falls sie sich ändert.
   *  MUSS vor `quickstartItems` stehen — sonst nutzt der Feld-Initialisierer sie vor der Deklaration. */
  static readonly MateCourseBookId = 340;

  readonly quickstartItems: { key: string; icon: string; link: string }[] = [
    { key: 'random',  icon: 'casino', link: '/puzzles' },
    { key: 'mate',    icon: 'school', link: `/courses/${AppComponent.MateCourseBookId}/sequential` },
    { key: 'endless', icon: 'all_inclusive', link: '/puzzles/endless' },
    { key: 'guess',   icon: 'track_changes', link: '/guess' },
    { key: 'daily',   icon: 'today', link: '/puzzles/daily/today' },
    { key: 'weekly',  icon: 'article', link: '/weekly' },
  ];

  showApkUpdate = false;
  /** Details-Panel des Verbindungs-Banners (Offline-Info bzw. VPN/DNS-Hinweise) ausgeklappt? */
  showConnDetails = false;

  private readonly serverRestart = inject(ServerRestartService);

  /** Verbindungs-Banner — „Server unerreichbar“ tritt zurück, solange „Update wird eingespielt“ steht (EIN Banner,
   *  DESIGN 4.6); „offline“ geht immer vor. */
  connBanner(): ConnectivityProblem {
    const p = this.connectivity.problem();
    return p === 'unreachable' && this.serverRestart.waiting() ? null : p;
  }
  /** Umzugshinweis der alten Adresse — nur, wenn oben sonst nichts steht (EIN Banner, DESIGN 4.6). */
  showMoved(): boolean {
    return !this.showApkUpdate && !this.connectivity.problem() && !this.serverRestart.waiting()
      && !this.auth.isImpersonating && !this.appFullscreen;
  }
  private readonly APK_UPDATE_LS_KEY = 'rookhub_apk_seen_version';

  /**
   * Escape schliesst den Schnellstart — Tastatur-Bedienbarkeit. Das Changelog-Overlay schliesst
   * sich selbst (es gehoert zur Fusszeile, siehe `AppFooterComponent`).
   */
  @HostListener('document:keydown.escape')
  onEscape(): void { this.showQuickstart = false; }

  readonly shortcuts = inject(ShortcutService);
  /** `?` = Übersicht der Tasten, auf jeder Seite. */
  @HostListener('window:keydown', ['$event'])
  onKey(e: KeyboardEvent): void { this.shortcuts.onKey(e); if (!this.audience) this.present.onKey(e); }

  readonly present = inject(PresentService);
  @HostBinding('class.presenting') get presenting(): boolean { return !!this.present.link(); }
  setPage(page: unknown): void { this.shortcuts.page = this.present.page = page; }
  /** Ist das der Bildschirm fürs Publikum? Aus der Adresse, damit Kopf und Fuß nicht erst aufblitzen. */
  @HostBinding('class.audience') get audience(): boolean { return location.pathname === PRESENT_PATH; }

  private dlHandled = false;

  private destroyRef = inject(DestroyRef);

  /**
   * App-Vollbild aktiv (der Navbar-Schalter hat das GANZE Dokument ins Vollbild geschickt)?
   * Blendet als Host-Klasse Navbar + Fußzeile aus — der Inhalt bekommt den maximalen Platz.
   * Ein einzelnes Brett im Vollbild zählt bewusst NICHT (dort bleibt die App unsichtbar,
   * es gibt nichts auszublenden).
   */
  @HostBinding('class.app-fullscreen') appFullscreen = false;

  exitAppFullscreen(): void {
    void exitFullscreen();
  }

  constructor(
    private router: Router,
    locale: LocaleService,
    public auth: AuthService,
    private menu: MenuService,
    private discordLink: DiscordLinkService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
    private appUpdate: AppUpdateService,
    // App-weit instanziieren, damit der Offline-Queue-Sync ('online'-Listener) immer läuft.
    _offlineQueue: OfflineQueueService,
    // App-weit instanziieren: holt den CDK-Overlay-Container im Vollbild ins Vollbild-Element,
    // sonst sind Dialoge/Snackbars/Menüs dort unsichtbar (modale hingen die App fest).
    _fullscreenOverlay: FullscreenOverlayService,
    private offlinePrefetch: OfflinePrefetchService,
    private clientLog: ClientLogService,
    // Verbindungs-Banner (offline / Server unerreichbar) in der App-Shell.
    readonly connectivity: ConnectivityService,
    stockfish: StockfishService,
    analysisEngine: AnalysisEngineService,
    _theme: ThemeService,
    // App-weit instanziieren, damit beforeinstallprompt zuverlässig gefangen wird.
    readonly pwa: PwaInstallService,
    iconRegistry: MatIconRegistry,
    sanitizer: DomSanitizer
  ) {
    locale.init();
    // Discord-Markenlogo als SVG-Icon registrieren (auch hier, damit der Footer-Link unabhängig
    // von der Init-Reihenfolge der Navbar das Icon hat).
    iconRegistry.addSvgIconLiteral('discord', sanitizer.bypassSecurityTrustHtml(DISCORD_SVG));
    // Browser-Engine-Crashes/Hänger an die API melden (→ Elasticsearch/Kibana).
    stockfish.reportEngineEvent = (kind, detail) => clientLog.report('engine_stockfish_' + kind, detail);
    analysisEngine.reportEngineEvent = (kind, detail) => clientLog.report('engine_analysis_' + kind, detail);
    // Wiederhergestellte Verbindung (nach „Server unerreichbar") als Diagnose-Event melden —
    // macht Client-seitige Ausfälle (VPN-/DNS-Blockade) in Kibana sichtbar.
    connectivity.reportRecovery = (kind, detail) => clientLog.report(kind, detail);
  }

  ngOnInit(): void {
    // Kommt der Aufrufer per Sprung von der Turnierseite, bringt er einen Einmal-Code mit — den
    // gegen eine eigene Anmeldung tauschen, bevor die erste Seite ihre Daten holt.
    void this.handoff.consumeIncoming();

    // Das zweite Fenster erbt den sessionStorage der Seite, die es geöffnet hat, steuert aber nichts.
    if (!this.audience) this.present.resume();
    this.shortcuts.global = () => this.present.shortcuts();

    // App-Vollbild-Zustand nachführen (Navbar-Schalter, Esc, F11-Wechsel).
    const offFs = onFullscreenChange(() => this.appFullscreen = isFullscreen(document.documentElement));
    this.destroyRef.onDestroy(offFs);

    // APK-Update-Banner: nur auf Android im Standalone-Modus (= TWA-App). Ohne Merker ist die App
    // frisch installiert — /install liefert immer die neueste APK, also Stand merken statt
    // sofort zum Update aufzufordern.
    if (this.pwa.isAndroid && this.pwa.isInstalled()) {
      const stored = localStorage.getItem(this.APK_UPDATE_LS_KEY);
      if (stored === null) localStorage.setItem(this.APK_UPDATE_LS_KEY, String(APK_VERSION));
      else this.showApkUpdate = APK_VERSION > parseInt(stored, 10);
    }

    // Offline-Pools (Standard + Endless) gleich beim Start vorab laden, sobald online —
    // nicht erst beim ersten Öffnen der Modi. Leicht verzögert, damit der Initial-Load Vorrang hat.
    setTimeout(() => this.offlinePrefetch.prefetchAll(), 3000);
    window.addEventListener('online', () => this.offlinePrefetch.prefetchAll());

    // Service Worker: neue Fassung, gescheiterte Installation, kaputter Zustand und die
    // aktive Suche - alles im geteilten AppUpdateService, den auch die Turnierseite nutzt.
    this.appUpdate.start(this.destroyRef);

    // Persistenten Storage anfordern: Android evict bei Speicherdruck einzelne SW-Cache-Einträge
    // (z. B. einen Lazy-Chunk, während die referenzierende index.html bleibt) — die deploy-
    // unabhängige Hauptursache des unrecoverable-Zustands (angular/angular#36539). persist()
    // nimmt unseren Storage von dieser Auto-Eviction aus; installierte PWAs/TWAs bekommen das
    // auf Android i. d. R. ohne Nutzer-Prompt. Fire-and-forget, Ablehnung nur Telemetrie.
    this.storagePersist = this.requestPersistentStorage();

    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get('quickstart') === '1') {
        this.showQuickstart = true;
        // Clean up query param
        window.history.replaceState({}, '', window.location.pathname);
      }
      this.handleDiscordLinkParam(params);
    });
  }

  /** Laufende SW-Selbstheilung - Testhaken; die Arbeit macht der geteilte Dienst. */
  get swRecovery(): Promise<void> | undefined { return this.appUpdate.recovery; }

  /** Laufende Persistenz-Anfrage — Feld, damit Tests den async-Ablauf deterministisch awaiten können. */
  storagePersist?: Promise<void>;

  /** In Methode gekapselt, damit Tests den StorageManager stubben können. */
  protected storageManager(): StorageManager | undefined {
    return typeof navigator !== 'undefined' ? navigator.storage : undefined;
  }

  /** Best-effort `navigator.storage.persist()`; nur eine ABLEHNUNG wird gemeldet (Grant = Normalfall). */
  private async requestPersistentStorage(): Promise<void> {
    try {
      const storage = this.storageManager();
      if (!storage?.persist || !storage.persisted) return; // API nicht verfügbar (alte Browser)
      if (await storage.persisted()) return;               // schon persistent → nichts zu tun
      const granted = await storage.persist();
      if (!granted) this.clientLog.report('storage_persist_denied');
    } catch { /* optionale API — Fehler bewusst still */ }
  }

  /** Nach einer neuen App-Version suchen (fehlertolerant; SW evtl. noch nicht registriert). */
  /**
   * Bot-Link `?dl=<token>`: eingeloggt -> nach Rückfrage mit dem Discord-Namen verknüpfen (nie still:
   * der Token bindet nicht den Empfänger, ein fremder Link verknüpfte sonst das Discord-Konto des Absenders);
   * anonym -> Token vormerken (nach Login/Registrierung dieselbe Rückfrage). Param wird aus der URL entfernt.
   */
  private handleDiscordLinkParam(params: URLSearchParams): void {
    if (this.dlHandled) return;
    const token = params.get('dl');
    if (!token) return;
    this.dlHandled = true;

    // 'dl' aus der URL entfernen, andere Query-Params + Pfad behalten.
    params.delete('dl');
    const qs = params.toString();
    window.history.replaceState({}, '', window.location.pathname + (qs ? '?' + qs : ''));

    if (this.auth.isLoggedIn) {
      this.discordLink.confirmAndLink(token).subscribe();
    } else {
      this.discordLink.stash(token);
      this.snackbar.warn(this.translate.instant('profile.discord.stashed'));
    }
  }

  dismissApkUpdate(): void {
    localStorage.setItem(this.APK_UPDATE_LS_KEY, String(APK_VERSION));
    this.showApkUpdate = false;
  }

}
