import { ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, effect, inject } from '@angular/core';
import { IsActiveMatchOptions, NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatMenuModule } from '@angular/material/menu';
import { filter, map } from 'rxjs';
import { AuthService } from '@rh/core/auth.service';
import { HandoffService } from '@rh/core/handoff.service';
// Impersonation reist mit dem Sprung mit (1.074.0) — der Streifen gehört deshalb auf jede Oberfläche.
import { ImpersonationBannerComponent } from '@rh/shared/impersonation-banner/impersonation-banner.component';
import { MovedStripComponent } from '@rh/shared/moved-banner/moved-strip.component';
import { authLinkQuery } from '@rh/core/return-url.util';
import { LocaleService } from '@rh/core/locale.service';
import { ThemeService } from '@rh/core/theme.service';
import { environment } from '../../src/environments/environment';
import { ClaimPromptComponent } from './shared/claim-prompt.component';
import { ClubContextService } from './core/club-context.service';
import { ShareRevokeFailures } from './core/share-revoke-failures';

/** Seiten mit ~1240 px statt 780: Vereinspartien (l-club-table), Prognosen und geteilte Begegnung (d2-l-breit-bretter: Bretter
 *  ab 1280 px zweispaltig), Konto-Vorschläge (d2-l-konten-zeilen-breit: die Vorschläge eines Spielers nebeneinander) und
 *  Übertragungen (z1-l-uebertragungen-breite: vierspaltige Tabelle, lange Namen nicht zweizeilig). Auch „Partien hinzufügen"
 *  und „Vereine" (z3-l-reiter-springen): sonst sprangen Wortmarke und Reiter beim Wechsel um ~230 px; das Formular von
 *  „Partien hinzufügen" bleibt per leaguehub.scss linksbündig schmal, die Vereine-Tabelle nutzt die Breite. */
// d12-l-nav-umbruch-einzelwort: auch Übersicht und Saisonbericht (Reiter seit 1.04x) — sonst sprang der Kopf beim Wechsel dorthin.
// d13-l-geteilte-partie-brett-klein: auch die geteilte Partie (/partie/{token}) — Brett und Zugliste nebeneinander brauchen die Breite.
const MID_PAGES = /^\/(?:verein(?:\/neu|\/uebersicht)?|vereine|konten|uebertragungen|bericht|s\/[^/?#]+|partie\/[^/?#]+)?(?:[?#]|$)/;
// d16-l-rechtsseiten-kopf-schmal: die Rechtsseiten nur, solange Reiter da sind — abgemeldet bleibt ihre schmale Spalte.
const LEGAL_PAGES = /^\/(?:impressum|privacy|account-deletion)(?:[?#]|$)/;

/**
 * Hülle von LeagueHub: Wortmarke, rechts Anmelden bzw. Name + Abmelden, unten Version und Datenschutz.
 * Beim Start übernimmt `consumeIncoming()` eine Anmeldung aus RookHub (Sprung-Code oder geteiltes Cookie);
 * wer keine hat, meldet sich hier über RookHubs Maske an — dasselbe Konto.
 */
@Component({
  selector: 'lh-root',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, ClaimPromptComponent, MatMenuModule, ImpersonationBannerComponent, MovedStripComponent],
  template: `
    <app-impersonation-banner />
    <app-moved-strip [hiddenOn]="movedHiddenOn" />
    <header class="top">
      <div class="wrap top-row" [class.wide]="wide()" [class.mid]="mid()">
        <a class="brand" routerLink="/">LeagueHub</a>
        <nav class="account">
          @if (user() && clubs.clubs().length > 1) {
            <!-- mehrere Vereine (0.698.0): Umschalter, gemerkt im Gerät; ein Verein → unsichtbar -->
            <label class="club-switch desk">Verein
              <select (change)="switchClub(+$any($event.target).value)" aria-label="Verein wählen">
                @for (c of clubs.clubs(); track c.id) {
                  <option [value]="c.id" [selected]="c.id === clubs.current()?.id">{{ c.name }}</option>
                }
              </select>
            </label>
          }
          @if (user(); as u) {
            <span class="who desk">{{ u.username }}</span>
            <button type="button" class="btn-sec desk" (click)="logout()">Abmelden</button>
            <!-- UI-Sweep 2026-10-10 (l-nav-mobile): am Handy EIN Konto-Knopf, dahinter Name, Verein wechseln, Abmelden -->
            <button type="button" class="btn-sec acct-btn mob" [matMenuTriggerFor]="acctMenu"
                    [attr.aria-label]="'Konto ' + u.username" title="Konto"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2"
                      stroke-linecap="round" stroke-linejoin="round" d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"/></svg>▾</button>
            <mat-menu #acctMenu="matMenu" xPosition="before" class="lh-menu">
              <button mat-menu-item type="button" class="acct-who" disabled>{{ u.username }}</button>
              @if (clubs.clubs().length > 1) {
                @for (c of clubs.clubs(); track c.id) {
                  <button mat-menu-item type="button" class="acct-club" [attr.aria-current]="c.id === clubs.current()?.id ? 'true' : null"
                          (click)="switchClub(c.id)">{{ c.id === clubs.current()?.id ? '✓ ' : '' }}{{ c.name }}</button>
                }
              }
              <button mat-menu-item type="button" class="acct-logout" (click)="logout()">Abmelden</button>
            </mat-menu>
          } @else if (!onLogin()) {
            <!-- UI-Sweep 2026-10-10 (x-login-headbtn): auf /login selbst kein zweiter „Anmelden“-Knopf -->
            <a class="btn-sec" routerLink="/login" [queryParams]="authQuery()">Anmelden</a>
          }
        </nav>
      </div>
      <!-- UI-Sweep 2026-10-11 (r2-l-subtitle): allgemein statt „Tiroler Mannschaftsmeisterschaft" — LeagueHub zeigt auch die
           Bundesliga und bayerische Ligen, und die Zeile steht auch vor der Anmeldung, wo der Verein noch unbekannt ist. -->
      <!-- UI-Sweep 2026-10-11 (d2-l-kopf-lede-mobile, z3-l-kopf-lede-laptop): nur abgemeldet, in allen Breiten — Angemeldete
           kennen LeagueHub, der Satz kostete auf jeder Seite ~36–60 px über der Hauptsache. -->
      <p class="wrap lede" [class.work]="work()" [class.anon]="!user()" [class.wide]="wide()" [class.mid]="mid()">Wer sitzt euch gegenüber? Aufstellungs-Prognosen für eure Mannschaftskämpfe.</p>
      @if (tabs()) {
        <nav class="wrap tabs" aria-label="Bereiche" [class.wide]="wide()" [class.mid]="mid()">
          @if (nav().view) {
            <!-- d8-l-start-reiter-ohne-aktiv: nur der Pfad exakt — „exact: true“ verglich auch ?liga=…&runde=…, „Prognosen“ war nie aktiv -->
            <a routerLink="/" routerLinkActive="on" [routerLinkActiveOptions]="exactPath">Prognosen</a>
            <a routerLink="/verein" routerLinkActive="on" [routerLinkActiveOptions]="exactPath">Vereinspartien</a>
            <a routerLink="/verein/uebersicht" routerLinkActive="on">Übersicht</a>
            <a routerLink="/bericht" routerLinkActive="on">Saisonbericht</a>
          }
          @if (nav().contribute) { <a routerLink="/verein/neu" routerLinkActive="on">Partien hinzufügen</a> }
          @if (nav().manage) {
            <a routerLink="/konten" routerLinkActive="on">Konto-Vorschläge</a>
            <a routerLink="/uebertragungen" routerLinkActive="on">Übertragungen</a>
            @if (nav().admin) { <a routerLink="/vereine" routerLinkActive="on">Vereine</a> }
          }
        </nav>
      }
    </header>
    <!-- Die Formular-Korrektur braucht Foto, Brett und Zugliste nebeneinander — dort ist die Seite breiter. -->
    <!-- nicht beim Einstieg als ein Nutzer: die Schlüssel dieses Browsers gehören dem Admin, nicht dem Nutzer -->
    <lh-claim-prompt class="wrap" [class.wide]="wide()" [class.mid]="mid()" [userId]="user()?.impersonating ? null : user()?.userId ?? null" />
    <!-- Ein Teilen-Link, dessen Widerruf scheiterte, gilt weiter: melden, auch wenn seine Begegnung nicht mehr zu sehen ist. -->
    @for (f of revokeFailures.shown(); track f.token) {
      <div class="wrap revoke-failed" role="alert" [class.wide]="wide()" [class.mid]="mid()">
        <p class="err">Der Teilen-Link zu {{ f.name }} ließ sich nicht widerrufen und gilt weiter.</p>
        <p class="actions">
          <button type="button" class="btn-sec" [disabled]="f.busy" [attr.aria-busy]="f.busy || null" (click)="revokeFailures.retry(f)">Noch einmal widerrufen</button>
          <button type="button" class="btn-sec" [disabled]="f.busy" (click)="revokeFailures.dismiss(f.token)">Hinweis schließen</button>
        </p>
      </div>
    }
    <main class="wrap" [class.wide]="wide()" [class.mid]="mid()"><router-outlet /></main>
    <!-- d2-l-breite-seiten-flucht: Kopf, Reiter, Inhalt und Fuß in derselben Breite — sonst sprang die linke Kante. -->
    <footer class="wrap foot" [class.wide]="wide()" [class.mid]="mid()">
      <span>v{{ version }}</span>
      <a routerLink="/impressum">Impressum</a>
      <a routerLink="/privacy">Datenschutz</a>
    </footer>
  `,
})
export class LeagueHubAppComponent implements OnInit {
  /** Kein Umzugshinweis auf den geteilten Seiten (Begegnung, Partie): dort sind Gäste. */
  readonly movedHiddenOn = /^\/(?:s|partie)\//;
  private readonly auth = inject(AuthService);
  private readonly handoff = inject(HandoffService);
  private readonly router = inject(Router);
  private readonly locale = inject(LocaleService);
  /** Nur injizieren genügt: hell/dunkel wie in RookHub (geteilter Design-Modus, setzt html.dark-theme). */
  private readonly theme = inject(ThemeService);
  readonly user = toSignal(this.auth.currentUser$, { initialValue: this.auth.currentUser });
  /** Der Verein des Kontos (0.698.0) — Umschalter im Kopf, wenn es mehrere sind. */
  readonly clubs = inject(ClubContextService);
  readonly revokeFailures = inject(ShareRevokeFailures);
  readonly version = environment.version;
  /** Reiter aktiv nach dem Pfad allein — Prognosen/Vereinspartien tragen Query-Parameter (Liga, Runde, Suche). */
  readonly exactPath: IsActiveMatchOptions = { paths: 'exact', queryParams: 'ignored', matrixParams: 'ignored', fragment: 'ignored' };
  /** Reiter nur für freigeschaltete Konten; neu gerechnet, wenn sich die Anmeldung ändert. */
  readonly nav = computed(() => {
    this.user();
    const manage = this.auth.has('league.manage');
    // „Vereine" (0.700.0): der Server verlangt Admin UND league.manage
    return { view: this.auth.has('league.view'), contribute: this.auth.has('league.contribute'), manage, admin: manage && !!this.auth.isAdmin };
  });
  /** Reiterleiste nur mit mindestens einem Reiter. */
  readonly tabs = computed(() => !!this.user() && (this.nav().view || this.nav().contribute || this.nav().manage));
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly url = toSignal(this.router.events.pipe(filter(e => e instanceof NavigationEnd), map(() => this.router.url)),
    { initialValue: this.router.url });
  /** Formular prüfen und die Korrektur einer Vereinspartie (d2-l-korrigieren-layout: dieselbe Seite, auch sie braucht Foto,
   *  Brett und Zugliste nebeneinander). */
  readonly wide = computed(() => /^\/verein\/(formular|partie)\//.test(this.url()));
  /** Vereinspartien (UI-Sweep 2026-10-10, l-club-table): die Tabelle bekommt ~1240 px statt 780 — Namen und Eröffnung
   *  brachen sonst auf zwei, drei Zeilen um. */
  readonly mid = computed(() => !this.wide() && (MID_PAGES.test(this.url()) || this.tabs() && LEGAL_PAGES.test(this.url())));
  /** Auf der Anmeldemaske selbst gibt es oben keinen „Anmelden“-Knopf (UI-Sweep 2026-10-10, x-login-headbtn). */
  readonly onLogin = computed(() => this.url().split(/[?#]/)[0] === '/login');
  /** „Formular prüfen" (angemeldet und über den Teilen-Link): am Handy fällt dort der Werbesatz weg (UX-036) — er kostete
   *  drei Zeilen über Prüfteil und Brett, und vom Brett war im ersten Bildschirm nur die oberste Reihe zu sehen. */
  readonly work = computed(() => /^\/(verein\/(formular|partie)|s\/[^/?#]+\/formular)\//.test(this.url()));
  /** „Anmelden“ fuehrt hierher zurueck (UX-020) — bisher fest „/“, auch von /verein/neu, /s/<token> oder der
   *  Registrierung mit eigenem Ziel. Rueckfall „/“: LeagueHub hat kein /dashboard. */
  readonly authQuery = computed(() => authLinkQuery(this.url(), '/'));

  constructor() {
    // Angemeldet: die Vereine des Kontos holen (Umschalter, Texte); die Aufrufe selbst warten ohnehin darauf.
    effect(() => {
      if (this.user()) this.clubs.ensure().subscribe();
    });
    // Am Handy scrollen die Reiter waagrecht (l-nav-mobile): der aktive soll sichtbar sein, nicht am Rand angeschnitten.
    effect(() => {
      this.url();
      setTimeout(() => this.revealActiveTab());
    });
  }

  /** Bringt den aktiven Reiter in den sichtbaren Teil der Reiterzeile — nur deren `scrollLeft`, nie die Seite. */
  revealActiveTab(): void {
    const bar = this.host.nativeElement.querySelector('nav.tabs') as HTMLElement | null;
    const on = bar?.querySelector('a.on') as HTMLElement | null;
    if (!bar || !on || bar.scrollWidth <= bar.clientWidth) return;
    const left = on.getBoundingClientRect().left - bar.getBoundingClientRect().left + bar.scrollLeft;
    const right = left + on.offsetWidth, pad = 28;
    if (left < bar.scrollLeft) bar.scrollLeft = Math.max(0, left - pad);
    // d13-l-aktiver-reiter-in-der-maske: die letzten 28 px blendet die Maske aus — dort gilt der Reiter noch nicht als sichtbar.
    else if (right > bar.scrollLeft + bar.clientWidth - pad) bar.scrollLeft = right - bar.clientWidth + pad;
  }

  /** Verein wechseln: gemerkt, dann die Seite neu — nichts vom alten Verein (Listen, Entwürfe, Formulare) bleibt stehen. */
  switchClub(id: number): void {
    if (id === this.clubs.current()?.id) return;
    this.clubs.select(id);
    this.reload();
  }

  /** Eigene Methode, damit die Specs sie ersetzen können. */
  reload(): void {
    window.location.reload();
  }

  ngOnInit(): void {
    // Die Seite ist deutsch (Tiroler Ligen); die geteilten Masken (Anmelden, Datenschutz) zeigen es ebenso —
    // ANGEZEIGT, ohne die Sprachwahl aus RookHub zu überschreiben.
    this.locale.init();
    this.locale.applyUnsaved('de');
    void this.handoff.consumeIncoming();
  }

  logout(): void {
    this.auth.logout();
    void this.router.navigateByUrl('/login');
  }
}
