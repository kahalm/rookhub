import { ChangeDetectorRef, Component, HostListener, Input, OnDestroy, OnInit, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { DomSanitizer } from '@angular/platform-browser';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { MatIconModule, MatIconRegistry } from '@angular/material/icon';
import { A11yModule } from '@angular/cdk/a11y';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { environment } from '../../../environments/environment';
import { ChangelogEntry } from '../../../environments/changelog';
import { BRAND, POWERED_BY, ROOKHUB_SOURCE_URL } from '../../core/brand';
import { DISCORD_INVITE_URL, DISCORD_SVG, FEEDBACK_URL, KOFI_URL } from '../../core/community';
import { partnerSiteUrl } from '../../core/partner-site';
import { LEGAL_SITE } from '../../core/legal-site';
import { FooterPresenceService } from './footer-presence';

/**
 * Die Fusszeile — und das Changelog-Overlay, das ihr Versionslink oeffnet.
 *
 * <p>Beide Oberflaechen benutzen DIESE Komponente (RookHub und die Turnierseite ueber `@rh/*`).
 * Vorher lag sie im Template von RookHubs `AppComponent`, die Turnierseite hatte gar keine —
 * eine Kopie waere die naechste Stelle gewesen, die auseinanderlaeuft.</p>
 *
 * <p>Der Hilfe-Link ist der einzige Teil, der sich unterscheiden MUSS: die Hilfeseite gibt es nur
 * in RookHub. Gefragt wird die Routentabelle, nicht der Hostname — das stimmt auch auf einem
 * Entwicklungsserver, wo die Adresse nichts verraet. Fehlt die Route und gibt es keine
 * Schwesterseite (localhost, IP), entfaellt der Link ganz, statt ins Leere zu zeigen.</p>
 */
@Component({
  selector: 'app-footer',
  standalone: true,
  imports: [DatePipe, RouterLink, MatIconModule, A11yModule, TranslatePipe],
  template: `
    <footer class="app-footer" [class.hide-on-mobile]="hideOnMobile">
      @if (changelogLink) {
        <span class="version-link" role="button" tabindex="0"
              [attr.aria-label]="'app.changelogTitle' | translate"
              (click)="toggleChangelog()"
              (keydown.enter)="toggleChangelog()"
              (keydown.space)="$event.preventDefault(); toggleChangelog()">v{{ version }}@if (!production) { <span class="dev-badge">dev</span>}</span>
      } @else {
        <span class="version-text">v{{ version }}@if (!production) { <span class="dev-badge">dev</span>}</span>
      }
      @if (brand.custom) {
        <span class="footer-sep">·</span>
        <a class="feedback-link powered" [href]="sourceUrl" target="_blank" rel="noopener noreferrer">{{ poweredBy }}</a>
      }
      @if (helpRoute) {
        <span class="footer-sep">·</span>
        <a class="feedback-link" routerLink="/help">{{ 'nav.help' | translate }}</a>
      } @else if (helpHref) {
        <span class="footer-sep">·</span>
        <a class="feedback-link" [href]="helpHref">{{ 'nav.help' | translate }}</a>
      }
      <span class="footer-sep">·</span>
      <a class="feedback-link" [href]="feedbackUrl" target="_blank" rel="noopener noreferrer">{{ 'app.feedback' | translate }}</a>
      <span class="footer-sep">·</span>
      <a class="discord-link" [href]="discordUrl" target="_blank" rel="noopener noreferrer"
         [attr.aria-label]="'nav.discord' | translate">
        <mat-icon svgIcon="discord" aria-hidden="true"></mat-icon><span>{{ 'nav.discord' | translate }}</span>
      </a>
      <span class="footer-sep">·</span>
      <a class="kofi-link" [href]="kofiUrl" target="_blank" rel="noopener noreferrer"
         [attr.aria-label]="'nav.support' | translate">
        <mat-icon aria-hidden="true">local_cafe</mat-icon><span>{{ 'nav.support' | translate }}</span>
      </a>
      <!-- Impressum und Datenschutz fuer alle, auch eingeloggt (UX-017) — vorher nur unter der Anmeldekarte, die
           Eingeloggte nie sehen. Nur, wo die App die Route hat (wie der Hilfe-Link); KidHub-artig ohne Impressum. -->
      <!-- Beide Rechtslinks als EINE Gruppe (a1-t-fuss-rechtslinks-en): am Handy englisch stand „Imprint" hinten in der
           Discord-Zeile, „Privacy Policy" allein darunter. Breit wirkt die Huelle nicht (display: contents). -->
      @if (imprintRoute || privacyRoute) {
        <span class="legal-group">
          @if (imprintRoute) {
            <span class="footer-sep">·</span>
            <a class="feedback-link legal-link" routerLink="/impressum">{{ 'legal.impressum.title' | translate }}</a>
          }
          @if (privacyRoute) {
            <span class="footer-sep">·</span>
            <a class="feedback-link legal-link" routerLink="/privacy">{{ 'legal.privacy.link' | translate }}</a>
          }
        </span>
      }
    </footer>

    @if (showChangelog) {
      <div class="changelog-overlay" (click)="showChangelog = false">
        <div class="changelog-content rh-scroll-hint" (click)="$event.stopPropagation()"
             role="dialog" aria-modal="true" [attr.aria-label]="'app.changelogTitle' | translate" cdkTrapFocus>
          <div class="changelog-header">
            <h3>{{ 'app.changelogTitle' | translate }}</h3>
            <button (click)="showChangelog = false" [attr.aria-label]="'common.close' | translate" cdkFocusInitial>&times;</button>
          </div>
          <!-- Seitenweise (Codereview W5 F8-008): alle ~1500 Versionen mit ~2100 Zeilen auf einmal zu rendern kostete
               beim Oeffnen spuerbar Zeit, gelesen werden fast immer nur die neuesten. -->
          @for (entry of visibleChangelog; track entry.version) {
            <div class="changelog-entry">
              <strong>v{{ entry.version }}</strong> <span class="changelog-date">{{ entry.date | date:'mediumDate' }}</span>
              <ul>
                @for (change of entry.changes; track change.en) {
                  <li>{{ changeText(change) }}</li>
                }
              </ul>
            </div>
          }
          @if (changelog.length > changelogShown) {
            <button type="button" class="changelog-more" (click)="showOlderChangelog()">
              {{ 'app.changelogMore' | translate }}
            </button>
          }
        </div>
      </div>
    }
  `,
  styles: [`
    /* 60 % statt 47 % (a1-t-fuss-kontrast): 47 % ergab hell 3,6:1 bei 12-px-Schrift, 60 % ≈ 5,7:1 (DESIGN 3.1/7). */
    .app-footer { text-align: center; padding: 8px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-size: 0.75rem; }
    .legal-group { display: contents; }
    /* Am Handy ausblenden ist RookHubs Vorgabe (das Menue traegt Hilfe/Changelog mit Version/
       Feedback/Discord selbst, UX-053). Die Turnierseite hat keinen solchen Ersatz und schaltet es per Input ab —
       die Klasse traegt die Absicht der Huelle, nicht ein Selektor auf ein Wurzel-Tag. */
    @media (max-width: 768px) { .app-footer.hide-on-mobile { display: none; } }
    @media (max-width: 768px) {
      /* Wo die Fusszeile am Handy stehen bleibt (Turnierseite), sind ihre Links der einzige Weg
         zu Version, Hilfe und Rueckmeldung — als 14 px hoher Fliesstext waren sie kaum zu
         treffen. Padding statt groesserer Schrift: die Zeile bleibt eine Fusszeile. Auf RookHub
         ist sie hier ohnehin ausgeblendet, die Regel wirkt dort nicht. */
      /* Volle Beruehrziele (44 px, UX-017/UX-072) fuer JEDEN Link — 10 px Padding auf 12-px-Text ergaben ~34 px, und
         „v0.596.2" lag dicht neben „Feedback". inline-flex + center setzt nebenbei das Discord-/Ko-fi-Symbol auf die
         Hoehe seines Textes (vorher sass es sichtbar hoeher). */
      .app-footer a, .app-footer .version-link, .app-footer .version-text {
        display: inline-flex; align-items: center; min-height: 44px; padding: 0 4px; vertical-align: middle;
      }
      /* Umbruch nur ZWISCHEN den Eintraegen, Abstand statt Trennpunkt: als eigenes Span blieb der Punkt am Zeilenende
         haengen („Discord-Community ·", darunter „Entwickler unterstuetzen" allein). */
      .app-footer { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; column-gap: 14px; }
      .app-footer .footer-sep { display: none; }
      /* Impressum + Datenschutz immer gemeinsam in einer eigenen Zeile (a1-t-fuss-rechtslinks-en). */
      .app-footer .legal-group {
        display: inline-flex; flex-wrap: nowrap; flex-basis: 100%; justify-content: center; align-items: center; column-gap: 14px;
      }
    }
    @media (max-width: 299.98px) { .app-footer .legal-group { flex-wrap: wrap; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    .version-link { cursor: pointer; }
    /* Hover voll deckend statt 65 % des schon gedaempften Tons — sonst waere Hover blasser als Ruhe (a1-t-fuss-kontrast). */
    .version-link:hover { color: var(--mat-sys-on-surface); text-decoration: underline; }
    .footer-sep { margin: 0 6px; color: color-mix(in srgb, var(--rh-ink) 40%, transparent); }
    /* Markenfarben je Modus abgestimmt (UX-055), jeweils mindestens 4,5:1 auf der Seite: Discord-Blau #5865F2
       hatte im Dunkeln 4,07:1, Ko-fi #ff5e5b im Hellen 3,0:1. Hell dunkler, dunkel heller getoent. */
    .discord-link {
      display: inline-flex; align-items: center; gap: 4px; vertical-align: middle;
      color: #4752c4; font-weight: 600; text-decoration: none;
    }
    .discord-link:hover { color: #3a43a8; text-decoration: underline; }
    :host-context(.dark-theme) .discord-link { color: #7983f5; }
    :host-context(.dark-theme) .discord-link:hover { color: #9aa1f8; }
    .discord-link mat-icon {
      font-size: 1.05rem; width: 1.05rem; height: 1.05rem; line-height: 1.05rem;
    }
    .discord-link mat-icon svg { display: block; width: 100%; height: 100%; }
    .kofi-link {
      display: inline-flex; align-items: center; gap: 4px; vertical-align: middle;
      color: #c7302d; font-weight: 600; text-decoration: none;
    }
    .kofi-link:hover { color: #a52623; text-decoration: underline; }
    :host-context(.dark-theme) .kofi-link { color: #ff5e5b; }
    :host-context(.dark-theme) .kofi-link:hover { color: #ff7e7b; }
    .kofi-link mat-icon {
      font-size: 1.05rem; width: 1.05rem; height: 1.05rem; line-height: 1.05rem;
    }
    .feedback-link { color: inherit; text-decoration: none; }
    .feedback-link:hover { color: var(--mat-sys-on-surface); text-decoration: underline; }
    .dev-badge { color: #ff9800; font-weight: bold; margin-left: 4px; }
    /* Das Overlay liegt in DIESER Ansicht — die gleichnamigen Regeln in RookHubs AppComponent
       sind dort gekapselt und erreichen es nicht: der Changelog stand ungestylt im Seitenfluss
       unter der Fusszeile (kein Abdunkeln, kein Kasten, kein Scrollen). AppComponent behaelt
       ihre Kopie fuer das Quickstart-Overlay. */
    .changelog-overlay {
      position: fixed; inset: 0; background: rgba(0,0,0,0.5);
      display: flex; align-items: center; justify-content: center; z-index: 1000;
    }
    .changelog-content {
      /* d12-rk-changelog-dunkel-im-hellen-design: Dialogfläche aus Tokens (DESIGN 3.1/5.6), hell und dunkel */
      /* nur background-color: die Kurzform löschte den Weiterscroll-Schatten (rh-scroll-hint, styles.scss) */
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
    .changelog-more {
      display: block; margin: 8px auto 0; min-height: 44px; padding: 0 16px; border-radius: 6px; cursor: pointer;
      background: none; color: inherit; border: 1px solid color-mix(in srgb, currentColor 35%, transparent);
    }
    .changelog-more:hover { border-color: currentColor; }
  `],
})
export class AppFooterComponent implements OnInit, OnDestroy {
  private readonly translate = inject(TranslateService);
  private readonly router = inject(Router);

  readonly brand = inject(BRAND);
  readonly poweredBy = POWERED_BY;
  readonly sourceUrl = ROOKHUB_SOURCE_URL;
  readonly version = environment.version;
  readonly production = environment.production;
  readonly discordUrl = DISCORD_INVITE_URL;
  readonly kofiUrl = KOFI_URL;
  readonly feedbackUrl = FEEDBACK_URL;

  /**
   * Bis 768px ausblenden? Vorgabe ja (RookHub: das ☰-Menue fuehrt zu Hilfe, Changelog mit
   * Versionsnummer, Feedback und Discord — fuer Gaeste wie Angemeldete, UX-053). Die Turnierseite setzt false — dort waere die Fusszeile am Handy sonst der
   * einzige, aber unsichtbare Weg zu Version, Hilfe und Rueckmeldung gewesen.
   */
  @Input() hideOnMobile = true;

  /**
   * Oeffnet die Versionsnummer das Changelog? Vorgabe ja (RookHub). Die Turnierseite setzt false: das Changelog ist
   * RookHubs (Puzzles, Kurse, Chessable) und fuer ihre Nutzer fast nur Fremdes — dort steht die Version als Text, und
   * am Handy liegt neben „Feedback / Bug melden" kein Ziel mehr, das man versehentlich trifft (UX-072).
   */
  @Input() changelogLink = true;

  /** Hat DIESE App eine eigene Hilfeseite? (RookHub ja, die Turnierseite nein.) */
  readonly helpRoute = this.router.config.some(r => r.path === 'help');
  /** Rechtsseiten in der Fusszeile (UX-017): RookHub und Turnierseite haben beide Wege; ein Impressum nur, wo
   *  LEGAL_SITE eins vorsieht. */
  readonly privacyRoute = this.router.config.some(r => r.path === 'privacy');
  readonly imprintRoute = inject(LEGAL_SITE).imprint && this.router.config.some(r => r.path === 'impressum');
  /** Sonst die Hilfe der Schwesterseite — oder gar kein Link. */
  readonly helpHref = this.helpRoute ? null : partnerSiteUrl() && `${partnerSiteUrl()}/help`;

  /**
   * Changelog-Eintraege — LEER bis zum ersten Oeffnen: das Array (~2,2 MB Prosa, Stand Oktober 2026) kommt als DATEN
   * (`/assets/changelog.json`, Codereview F8-008) per HttpClient und liegt weder im Initial-Bundle noch in einem
   * Lazy-Chunk. Quelle bleibt `environments/changelog-data.ts`; `scripts/changelog-json.mjs` erzeugt das JSON vor dem
   * Build. Im Service Worker steht es in der eigenen lazy-Gruppe `changelog` (ngsw-config.json) — eine neue Version
   * laedt es also nicht mehr auf jedem Geraet im Hintergrund nach, sondern erst, wenn jemand das Overlay oeffnet.
   * `changelog-data.ts` NIE importieren (auch nicht per dynamic import()): Wache `changelog-bundle.spec.ts`.
   */
  changelog: ChangelogEntry[] = [];
  showChangelog = false;

  /** Das Changelog als Asset — angular.json kopiert generated/changelog/changelog.json (nur Projekt `app`) dorthin. */
  static readonly ChangelogUrl = '/assets/changelog.json';

  /** Wie viele Versionen das Overlay je Schritt zeigt. */
  static readonly ChangelogPage = 30;
  /** Gerade gezeigte Versionen (die neuesten zuerst). */
  changelogShown = AppFooterComponent.ChangelogPage;

  get visibleChangelog(): ChangelogEntry[] {
    return this.changelog.slice(0, this.changelogShown);
  }

  showOlderChangelog(): void {
    this.changelogShown += AppFooterComponent.ChangelogPage;
  }

  private readonly presence = inject(FooterPresenceService);
  private readonly http = inject(HttpClient);
  /**
   * Das Kontomenü der Navbar ruft {@link openChangelog} über ein Output der App-Hülle auf — kein DOM-Ereignis in DIESER
   * Ansicht. Ohne `changeDetection` ist die Fußzeile in Angular 22 OnPush (neue Vorgabe), eine nicht markierte
   * OnPush-Ansicht zeichnet auch der Lauf nach der HTTP-Antwort nicht neu: das
   * Changelog lud, das Overlay erschien aber nie („Änderungsprotokoll öffnet nichts“, UI-Sweep 10.11.2026).
   */
  private readonly cdr = inject(ChangeDetectorRef);

  /** Meldet, wo diese Fusszeile die Rechtslinks zeigt — die Anmeldemaske laesst ihre eigene Zeile dort weg. */
  ngOnInit(): void {
    this.presence.presence.set(!this.privacyRoute ? 'none' : this.hideOnMobile ? 'wide' : 'always');
  }

  ngOnDestroy(): void { this.presence.presence.set('none'); }

  /** Laufender Nachlade-Vorgang — als Feld, damit Tests den async-Ablauf awaiten koennen. */
  changelogLoad?: Promise<void>;

  /** Overlay oeffnen (Navbar-Menue) — laedt die Eintraege beim ersten Oeffnen nach. */
  openChangelog(): void {
    this.showChangelog = true;
    this.changelogShown = AppFooterComponent.ChangelogPage;
    this.cdr.markForCheck();
    this.changelogLoad = this.loadChangelog();
  }

  /** Overlay per Versionslink auf-/zuklappen. */
  toggleChangelog(): void {
    this.showChangelog = !this.showChangelog;
    if (this.showChangelog) {
      this.changelogShown = AppFooterComponent.ChangelogPage;
      this.changelogLoad = this.loadChangelog();
    }
  }

  /** Escape schliesst das Overlay — dieselbe Tastatur-Bedienbarkeit wie vorher in der App-Hülle. */
  @HostListener('document:keydown.escape')
  onEscape(): void { this.showChangelog = false; }

  changeText(change: { en: string; de: string }): string {
    return this.translate.currentLang() === 'de' ? change.de : change.en;
  }

  /**
   * Lazy laden: erst beim Oeffnen, genau einmal. Ein Fehlschlag (offline ohne SW-Cache, Datei
   * fehlt) bleibt still — das Overlay zeigt dann nur den Kopf, und der naechste
   * Versuch laedt erneut (kein „geladen"-Merker im Fehlerfall).
   */
  constructor(iconRegistry: MatIconRegistry, sanitizer: DomSanitizer) {
    // Das Discord-Logo hier SELBST anmelden, damit die Fusszeile in jeder App fuer sich
    // funktioniert — die Turnierseite hat keine Navbar, die es sonst nebenbei anmeldet.
    // Doppelte Anmeldung mit demselben Literal ist harmlos (RookHubs AppComponent macht es
    // zusaetzlich, damit die Navbar es unabhaengig von der Reihenfolge schon hat).
    iconRegistry.addSvgIconLiteral('discord', sanitizer.bypassSecurityTrustHtml(DISCORD_SVG));
  }

  private async loadChangelog(): Promise<void> {
    if (this.changelog.length > 0) return;
    try {
      this.changelog = await firstValueFrom(this.http.get<ChangelogEntry[]>(AppFooterComponent.ChangelogUrl));
      this.cdr.markForCheck();
    } catch {
      /* still: das Overlay bleibt bis zum naechsten Versuch leer */
    }
  }
}
