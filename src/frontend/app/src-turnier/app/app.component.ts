import { Component, ChangeDetectionStrategy, DestroyRef, OnInit, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TurnierNavbarComponent } from './shell/turnier-navbar.component';
import { AppFooterComponent } from '@rh/shared/app-footer/app-footer.component';
import { ImpersonationBannerComponent } from '@rh/shared/impersonation-banner/impersonation-banner.component';
import { MovedBannerComponent } from '@rh/shared/moved-banner/moved-banner.component';
import { LocaleService } from '@rh/core/locale.service';
import { HandoffService } from '@rh/core/handoff.service';
import { ThemeService } from '@rh/core/theme.service';
import { AppUpdateService } from '@rh/core/app-update.service';

@Component({
  selector: 'trn-root',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Default,
  imports: [RouterOutlet, TurnierNavbarComponent, AppFooterComponent, ImpersonationBannerComponent, MovedBannerComponent],
  template: `
    <!-- Derselbe rote Streifen wie in RookHub: ein Einstieg in ein fremdes Konto ohne sichtbaren
         Hinweis ist die gefaehrliche Variante. -->
    <app-impersonation-banner />
    <app-moved-banner [hiddenOn]="movedHiddenOn" />
    <trn-navbar />
    <main><router-outlet /></main>
    <!-- Anders als in RookHub bleibt die Fusszeile auch am Handy stehen: hier ist sie der
         einzige Weg zu Version, Hilfe und Rueckmeldung — RookHubs Menue traegt diese Wege selbst. -->
    <!-- Version als Text: das Changelog ist RookHubs und fuer die Turnierseite fast nur Fremdes (UX-072). -->
    <app-footer [hideOnMobile]="false" [changelogLink]="false" />
  `,
  styles: [`
    /* 100vh ist am Handy HOEHER als der sichtbare Bereich (die Adressleiste zaehlt mit) —
       selbst die kurze Anmeldeseite liess sich um deren Hoehe scrollen und „wackelte" beim
       Antippen. svh ist die kleine, stabile Hoehe (dvh aenderte sie beim Ein-/Ausklappen der
       Leiste waehrend des Scrollens und loeste Relayouts aus); am Schreibtisch gleich 100vh.
       Die vh-Zeile davor ist der Rueckfall fuer Browser ohne svh. */
    :host { display: flex; flex-direction: column; min-height: 100vh; min-height: 100svh; }
    main { display: block; flex: 1; }
    /* Anmeldemasken am Handy ohne 80vh-Zentrierung (z1-t-auth-mobile-scroll): mit Kopf und dreizeiliger Fusszeile waren
       sie 879 px hoch bei 844 px Fenster — oben 80–150 px leer, die Rechtszeile unten angeschnitten. Die Karte steht
       direkt unter dem Kopf (wie ClubHub d2-c-auth-centered, LeagueHub UX-068); die geteilte Komponente bleibt (DESIGN 8.6). */
    @media (max-width: 599.98px) {
      :host ::ng-deep :is(app-login, app-register, app-forgot-password, app-reset-password) .auth-container {
        min-height: 0; padding-top: 16px;
      }
    }
  `],
})
export class TurnierAppComponent implements OnInit {
  /** Kein Umzugshinweis ueber geteilten Turnieren und Live-Brettern (Zuschauer, Beamer). */
  readonly movedHiddenOn = /^\/(?:t|live|tournaments\/[^/]+\/live)(?:\/|$)/;
  private locale = inject(LocaleService);
  private handoff = inject(HandoffService);
  // Nur injizieren genuegt: der Dienst liest den geteilten Modus und setzt die Klasse am
  // <html>-Element selbst. Ohne ihn stand die Turnierseite immer im hellen Grundzustand.
  private theme = inject(ThemeService);
  /**
   * Der Hinweis auf eine neue Fassung. Die Turnierseite registriert seit ihrem ersten Tag einen
   * Service Worker, hatte aber nie einen Hinweis darauf, dass eine neue Fassung bereitliegt —
   * ein offener Tab lief nach einem Deploy also unbegrenzt auf der ALTEN weiter, ohne jedes
   * Anzeichen. Derselbe Dienst wie in RookHub, keine zweite Fassung.
   */
  private appUpdate = inject(AppUpdateService);
  private destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    this.locale.init();
    this.appUpdate.start(this.destroyRef);
    // Kommt der Aufrufer per Sprung von RookHub, bringt er einen Einmal-Code mit — den gegen eine
    // eigene Anmeldung tauschen, BEVOR die erste Seite ihre Daten holt.
    void this.handoff.consumeIncoming().then(adopted => this.afterAdoption(adopted));
  }

  /**
   * Kalender und Turnierseiten sind seit 0.643.0 ohne Anmeldung offen — die erste Seite laedt deshalb schon als
   * GAST, waehrend die Uebernahme (Einmal-Code oder geteilte Anmeldung) noch laeuft; vorher stand der Gast dafuer
   * auf der Anmeldemaske, und `leaveLoginMask` brachte ihn zurueck. Steht die Anmeldung, einmal neu laden: sonst
   * fehlen Suchprofile, Merkliste und Favoriten, bis der Nutzer selbst neu laedt. Auf der Maske selbst nicht —
   * dort navigiert `leaveLoginMask` schon. Keine Schleife: danach ist er angemeldet, und `consumeIncoming` meldet
   * `false`.
   *
   * <p>„Auf der Maske“ heißt auch: eine Navigation dorthin ist noch unterwegs (2026-11-28). Die Adresszeile zeigt
   * /login erst am Navigationsende; bisher sah dieser Test währenddessen die vorige Adresse und lud neu, statt
   * `leaveLoginMask` den Rücksprung zu überlassen. Gleiche Prüfung wie dort ({@link HandoffService.loginMaskReturnUrl}).</p>
   */
  private afterAdoption(adopted: boolean): void {
    if (adopted && this.handoff.loginMaskReturnUrl() === undefined) this.reloadPage();
  }

  /** Eigene Methode, damit die Specs das Neuladen abfangen koennen. */
  protected reloadPage(): void { location.reload(); }
}
