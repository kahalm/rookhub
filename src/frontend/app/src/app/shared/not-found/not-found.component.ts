import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import { AppUpdateCheck, AppUpdateService } from '../../core/app-update.service';
import { StaleRouteReloadService } from '../../core/stale-route-reload.service';

/**
 * „Seite nicht gefunden“ (Codereview UX-026) — statt einer stummen Umleitung aufs Dashboard (RookHub) bzw. die
 * Prognosen (LeagueHub). OHNE Guard: ein Gast mit falschem oder veraltetem Link sah vorher die Anmeldemaske
 * „… um fortzufahren“, glaubte, dahinter warte der Inhalt, und stand nach der Anmeldung doch nur auf der Startseite.
 * Die Adresse bleibt in der Leiste stehen (keine Umleitung) — man sieht, welcher Link kaputt ist.
 *
 * Benutzt von RookHubs '**', vom Kurz-URL-Auflöser (`PublicSlugComponent`, unbekannter Alias oder Kapitel) und von
 * LeagueHubs '**'. „Zur Startseite“ ist „/“ — jede App weiß selbst, wohin das führt; die Hilfe nur, wo die App eine
 * eigene Hilfeseite hat (dieselbe Frage an die Routentabelle wie in der Fußzeile).
 *
 * Eine alte Fassung kennt neue Adressen nicht. Beim Anzeigen laufen deshalb zwei Prüfungen NEBENEINANDER, bis zur ersten
 * Antwort hinter dem Ladekreis (sonst blitzte der Text kurz auf):
 * 1. `AppUpdateService.checkServer` vergleicht die Server-Version (`/assets/version.json`, am Service Worker vorbei). Ist
 *    sie neuer, steht sofort der Hinweis mit „Aktualisieren“ da.
 * 2. Automatisch, einmal je Adresse und Tab (`StaleRouteReloadService`): neuere Fassung im Service Worker aktivieren und
 *    dieselbe Adresse neu laden. Der Service Worker antwortet erst, wenn die Fassung komplett geladen ist — bei langsamem
 *    Netz nach vielen Sekunden; neu geladen wird dann trotzdem noch, solange die Seite offen ist. Darf dieser Schritt
 *    nicht (Adresse schon einmal neu geladen), zählt nur, ob der Service Worker eine Fassung findet.
 * Bis 1.167.0 lief das nacheinander: Ein langsamer Service Worker verbrauchte die Gesamtgrenze, das Angebot kam nie.
 * Ein Ergebnis nach der Gesamtgrenze schaltet die Meldung noch um; nach dem Verlassen der Seite geschieht nichts mehr.
 * `phase` ist ein Signal, weil die Ergebnisse asynchron eintreffen und die OnPush-View sonst nicht neu gezeichnet würde.
 */
/** Spätestens dann steht die Meldung, auch wenn eine Versionsprüfung noch hängt. */
export const NOT_FOUND_CHECK_CAP_MS = 6000;

@Component({
  selector: 'app-not-found',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatProgressBarModule, MatProgressSpinnerModule, TranslatePipe],
  template: `
    @if (phase() === 'checking') {
      <div class="nf-checking" role="status" [attr.aria-label]="'common.loading' | translate">
        <mat-spinner diameter="40"></mat-spinner>
      </div>
    } @else {
      <section class="not-found">
        <h1>{{ 'app.notFound.title' | translate }}</h1>
        @if (phase() === 'update') {
          <p class="nf-update" role="status">
            @if (update()?.version; as v) { {{ 'app.notFound.updateText' | translate: { version: v } }} }
            @else { {{ 'app.notFound.updateTextPlain' | translate }} }
          </p>
          @if (reloading()) {
            <div class="nf-loading" role="status">
              <p>{{ 'app.notFound.updating' | translate }}</p>
              <mat-progress-bar mode="indeterminate" [attr.aria-label]="'common.loading' | translate"></mat-progress-bar>
            </div>
          } @else if (failed()) {
            <p class="nf-failed" role="alert">{{ 'app.notFound.updateFailed' | translate }}</p>
          }
        } @else {
          <p>{{ 'app.notFound.text' | translate }}</p>
        }
        <div class="nf-actions">
          @if (phase() === 'update') {
            <button mat-flat-button type="button" class="nf-reload" [disabled]="reloading()" (click)="reload()">
              {{ 'app.notFound.update' | translate }}</button>
            <a mat-button routerLink="/">{{ 'app.notFound.home' | translate }}</a>
          } @else {
            <a mat-flat-button routerLink="/">{{ 'app.notFound.home' | translate }}</a>
          }
          @if (helpRoute) {
            <a mat-button routerLink="/help">{{ 'nav.help' | translate }}</a>
          }
        </div>
      </section>
    }
  `,
  styles: [`
    .not-found { max-width: 560px; margin: 48px auto; padding: 0 16px; text-align: center; }
    .not-found h1 { font-size: 1.5rem; margin: 0 0 12px; }
    .not-found p { margin: 0 0 24px; line-height: 1.5; }
    .nf-loading { margin: 0 0 24px; }
    .not-found .nf-loading p { margin: 0 0 8px; }
    .nf-failed { color: var(--rh-error); }
    .nf-checking { display: flex; justify-content: center; margin: 48px auto; }
    .nf-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
  `],
})
export class NotFoundComponent {
  /** Hat DIESE App eine eigene Hilfeseite? (RookHub ja, LeagueHub nein.) */
  readonly helpRoute = inject(Router).config.some(r => r.path === 'help');

  private readonly staleRoute = inject(StaleRouteReloadService);
  private readonly appUpdate = inject(AppUpdateService);
  private destroyed = false;
  /** Es wird gleich neu geladen: Der Ladekreis bleibt, kein Aufblitzen des Textes. */
  private leaving = false;

  /** `checking`: noch keine Antwort (bleibt so, wenn neu geladen wird); `update`: Server neuer; `none`: Text. */
  readonly phase = signal<'checking' | 'update' | 'none'>('checking');
  readonly update = signal<AppUpdateCheck | null>(null);
  readonly reloading = signal(false);
  readonly failed = signal(false);

  constructor() {
    // UI-Sweep 2026-11-10 (d10-rk-404-ladekreis-haengt-ohne-sw-steuerung): Gesamtgrenze — hängt eine Prüfung, erscheint
    // die Meldung trotzdem nach höchstens NOT_FOUND_CHECK_CAP_MS (ein Ladekreis, der stehen bleibt, ist ein Fehler).
    const cap = setTimeout(() => this.giveUp(), NOT_FOUND_CHECK_CAP_MS);
    inject(DestroyRef).onDestroy(() => { this.destroyed = true; clearTimeout(cap); });
    void this.run().finally(() => { clearTimeout(cap); this.giveUp(); });
  }

  private async run(): Promise<void> {
    await Promise.allSettled([
      this.appUpdate.checkServer().then(r => this.offer(r)),
      this.staleRoute.canTry()
        ? this.staleRoute.reloadIfNewer(() => this.destroyed).then(reloads => { this.leaving = reloads; })
        : this.appUpdate.checkServiceWorker().then(r => this.offer(r)),
    ]);
  }

  /** Auch nach der Gesamtgrenze; eine schon genannte Nummer verdrängt der Service Worker (ohne Nummer) nicht. */
  private offer(check: AppUpdateCheck): void {
    if (this.destroyed || !check.available || this.update()?.version) return;
    this.update.set(check);
    this.phase.set('update');
  }

  private giveUp(): void {
    if (this.phase() === 'checking' && !this.leaving) this.phase.set('none');
  }

  async reload(): Promise<void> {
    if (this.reloading()) return;
    this.failed.set(false);
    this.reloading.set(true);
    if (await this.appUpdate.updateAndReload(() => this.destroyed)) return;   // die Seite lädt gleich neu
    this.reloading.set(false);
    this.failed.set(true);
  }
}
