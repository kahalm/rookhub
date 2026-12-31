import { Component, OnInit, ChangeDetectionStrategy, ElementRef, Optional, ViewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ProfileService } from '../../core/profile.service';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { apiErrorCodeText } from '../../core/api-error';
import { SnackbarService } from '../../core/snackbar.service';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatListModule } from '@angular/material/list';
import { MatIconModule } from '@angular/material/icon';
import { MatDividerModule } from '@angular/material/divider';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import {
  ProfileIdentityFormComponent, emailAnchorChanged,
} from '../../shared/profile-identity-form/profile-identity-form.component';
import { AuthService } from '../../core/auth.service';
import { DiscordLinkService } from '../../core/discord-link.service';
import { ApiTokensComponent } from './api-tokens.component';
import { SharedLinksCardComponent } from './shared-links-card.component';
import { EngineCardComponent } from './engine-card.component';
import { AnalyzeChoiceCardComponent } from './analyze-choice-card.component';
import { SummaryLanguageCardComponent } from './summary-language-card.component';
import { MoveNotationCardComponent } from './move-notation-card.component';
import { OfflineSettingsCardComponent } from './offline-settings-card.component';
import { ThemeCardComponent } from './theme-card.component';
import { ChangePasswordCardComponent } from './change-password-card.component';
import { DeleteAccountCardComponent } from './delete-account-card.component';
import { ACCOUNT_DELETE_SECTION, PROFILE_SECTION_PARAM } from '../../core/legal-site';

interface Profile {
  userId: number;
  username: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  displayName: string | null;
  fideId: string | null;
  chessResultsId: string | null;
  chessComUsername: string | null;
  lichessUsername: string | null;
  discordId: string | null;
  discordUsername: string | null;
  boardTheme: string | null;
  pieceSet: string | null;
  stockfishDepth: number | null;
  puzzleDifficulty: string | null;
  bookStockfishDepth: number | null;
}

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, FormsModule, MatCardModule, MatFormFieldModule, MatInputModule,
    MatButtonModule, MatProgressSpinnerModule, MatListModule,
    MatIconModule, MatDividerModule, TranslatePipe, LoadingSpinnerComponent, LoadErrorComponent,
    ApiTokensComponent, SharedLinksCardComponent, EngineCardComponent, AnalyzeChoiceCardComponent, SummaryLanguageCardComponent, MoveNotationCardComponent, OfflineSettingsCardComponent, ThemeCardComponent,
    ChangePasswordCardComponent, DeleteAccountCardComponent, ProfileIdentityFormComponent],
  template: `
    @if (loading) {
      <app-loading-spinner />
    } @else if (profile) {
      <div class="profile-container">
        <!-- d3-rk-profil-titel-ohne-abstand: Seitenkopf nach DESIGN 5.1 ueber der Karte (h1), nicht als kleiner
             mat-card-title, an dem die erste Abschnittsueberschrift „Erscheinungsbild“ klebte. -->
        <div class="header">
          <h1>{{ 'profile.title' | translate: { username: profile.username } }}</h1>
        </div>
        <mat-card>
          <mat-card-content>
            <!-- Darstellung (Hell/Dunkel + E-Ink-Modus) ganz oben (Nutzerwunsch 15.10.): auf einem E-Ink-Gerät ist das
                 die erste Einstellung, die man sucht. -->
            <app-theme-card></app-theme-card>
            <mat-divider class="discord-divider"></mat-divider>

            <form (ngSubmit)="save()" class="profile-form">
              <h4>{{ 'profile.personTitle' | translate }}</h4>
              <!-- Name, Anzeigename, E-Mail und die Spielerkennungen samt Spielersuche stehen in
                   EINER Komponente, die auch die Turnierseite benutzt: sie gehen ohnehin ueber
                   denselben PUT /api/profile, waren aber zweimal getippt. -->
              <app-profile-identity-form [profile]="profile" [savedEmail]="savedEmail"
                                         [(currentPassword)]="currentPassword" />

              <mat-form-field appearance="outline" subscriptSizing="dynamic">
                <mat-label>{{ 'profile.chessComUsername' | translate }}</mat-label>
                <input matInput [(ngModel)]="profile.chessComUsername" name="chessComUsername">
              </mat-form-field>
              <mat-form-field appearance="outline" subscriptSizing="dynamic">
                <mat-label>{{ 'profile.lichessUsername' | translate }}</mat-label>
                <input matInput [(ngModel)]="profile.lichessUsername" name="lichessUsername">
              </mat-form-field>
              <button mat-flat-button color="primary" type="submit" [disabled]="saving">
                {{ saving ? ('profile.saving' | translate) : ('common.save' | translate) }}
              </button>
            </form>

            <mat-divider class="discord-divider"></mat-divider>
            <div class="discord-section">
              <h4>{{ 'profile.discord.title' | translate }}</h4>
              @if (profile.discordId) {
                <div class="discord-linked">
                  <mat-icon class="discord-icon">link</mat-icon>
                  <span class="discord-name">{{ profile.discordUsername || profile.discordId }}</span>
                  <button mat-stroked-button color="warn" type="button" (click)="unlinkDiscord()" [disabled]="unlinking">
                    {{ 'profile.discord.unlink' | translate }}
                  </button>
                </div>
              } @else {
                <p class="discord-hint">{{ 'profile.discord.hint' | translate }}</p>
              }
            </div>

            <mat-divider class="discord-divider"></mat-divider>
            <app-api-tokens></app-api-tokens>

            <mat-divider class="discord-divider"></mat-divider>
            <app-shared-links-card></app-shared-links-card>

            <mat-divider class="discord-divider"></mat-divider>
            <app-engine-card></app-engine-card>

            <mat-divider class="discord-divider"></mat-divider>
            <app-analyze-choice-card></app-analyze-choice-card>

            <mat-divider class="discord-divider"></mat-divider>
            <app-summary-language-card></app-summary-language-card>

            <mat-divider class="discord-divider"></mat-divider>
            <app-move-notation-card></app-move-notation-card>

            <mat-divider class="discord-divider"></mat-divider>
            <app-offline-settings-card></app-offline-settings-card>

            <mat-divider class="discord-divider"></mat-divider>
            <app-change-password-card></app-change-password-card>

            <mat-divider class="discord-divider"></mat-divider>
            <app-delete-account-card [open]="openDelete"></app-delete-account-card>
          </mat-card-content>
        </mat-card>
      </div>
    } @else {
      <!-- Profil nicht ladbar (z. B. offline): statt einer weissen Seite Meldung + Erneut-Knopf, und die
           netzunabhaengigen Karten (Offline-Cache, Design) bleiben erreichbar. -->
      <div class="profile-container">
        <div class="header">
          <h1>{{ 'nav.profile' | translate }}</h1>
        </div>
        <mat-card>
          <mat-card-content>
            <app-theme-card></app-theme-card>
            <mat-divider class="discord-divider"></mat-divider>

            <app-load-error messageKey="profile.loadFailed" [error]="loadError" (retry)="load()" />

            <mat-divider class="discord-divider"></mat-divider>
            <app-offline-settings-card></app-offline-settings-card>
          </mat-card-content>
        </mat-card>
      </div>
    }
  `,
  styles: [`
    .profile-container { padding: 2rem; display: flex; flex-direction: column; align-items: center; }
    .header, mat-card { width: 600px; max-width: 95vw; box-sizing: border-box; }
    .header { display: flex; align-items: center; gap: 12px; margin: 0 0 12px; }
    .header h1 { margin: 0; }
    /* a1-t-profil-feldabstaende: alle Felder subscriptSizing="dynamic", Abstand einheitlich 16 px. */
    .profile-form { display: flex; flex-direction: column; gap: 16px; }
    .profile-form h4 { margin: 0; color: var(--rh-accent); }
    mat-form-field { width: 100%; }
    .name-row { display: flex; gap: 0.5rem; align-items: flex-start; flex-wrap: wrap; }
    .name-row mat-form-field { flex: 1; min-width: 140px; }
    .search-btn { height: 56px; white-space: nowrap; display: flex; align-items: center; gap: 4px; }
    .search-results {
      border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
      border-radius: 8px;
      padding: 0.75rem;
      margin-bottom: 0.5rem;
      max-height: 400px;
      overflow-y: auto;
    }
    .search-results h4 { margin: 0.5rem 0 0.25rem; color: var(--rh-accent); }
    .search-item { cursor: pointer; border-radius: 4px; }
    .search-item:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
    .player-info { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 14px; }
    .title { color: var(--rh-warn); }
    .elo { color: var(--rh-success); }
    .country { color: var(--rh-accent); font-size: 12px; }
    .id { color: color-mix(in srgb, var(--rh-ink) 70%, transparent); font-size: 12px; }
    .select-icon { color: var(--rh-accent); margin-left: auto; }
    .no-results { color: color-mix(in srgb, var(--rh-ink) 70%, transparent); font-style: italic; text-align: center; padding: 1rem 0; }
    .discord-divider { margin: 1.25rem 0 1rem; }
    .discord-section h4 { margin: 0 0 0.5rem; color: var(--rh-accent); }
    .discord-linked { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .discord-icon { color: #5865F2; }
    .discord-name { font-weight: 500; }
    .discord-linked button { margin-left: auto; }
    .discord-hint { color: color-mix(in srgb, var(--rh-ink) 70%, transparent); font-size: 0.85rem; margin: 0; }
    @media (max-width: 768px) {
      .profile-container { padding: 0.75rem; }
      .name-row mat-form-field { min-width: 0; flex-basis: 100%; }
      .search-btn { width: 100%; justify-content: center; }
      .search-results { max-height: 300px; }
    }
  `]
})
export class ProfileComponent implements OnInit {
  profile: Profile | null = null;
  loading = true;
  /** Fehler des letzten Ladens — `app-load-error` nennt daraus die Ursache. */
  loadError: unknown = null;
  saving = false;
  unlinking = false;
  /** Zuletzt gespeicherte E-Mail — Vergleichsstand fuer „Adresse geaendert, Passwort noetig". */
  savedEmail: string | null = null;
  /** Aktuelles Passwort, nur fuer einen E-Mail-Wechsel (Feld im Identitaets-Formular). */
  currentPassword = '';
  /** `?section=delete` (Knopf „Konto löschen …" auf /account-deletion, Codereview UX-023): die Karte „Konto
   *  loeschen" — der letzte Block der Seite — aufgeklappt und angesprungen, statt an allen anderen vorbeizuscrollen. */
  readonly openDelete: boolean;
  private deleteShown = false;

  /** Die Karte entsteht erst nach dem Laden des Profils; einmal hinscrollen, sobald sie da ist. */
  @ViewChild(DeleteAccountCardComponent, { read: ElementRef })
  set deleteCard(card: ElementRef<HTMLElement> | undefined) {
    if (!card || !this.openDelete || this.deleteShown) return;
    this.deleteShown = true;
    card.nativeElement.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }

  constructor(
    private profileService: ProfileService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
    private discordLink: DiscordLinkService,
    private auth: AuthService,
    @Optional() route?: ActivatedRoute,
  ) {
    this.openDelete = route?.snapshot.queryParamMap.get(PROFILE_SECTION_PARAM) === ACCOUNT_DELETE_SECTION;
  }

  ngOnInit(): void {
    this.load();
  }

  /** Profil holen; auch der Erneut-Knopf des Fehlerzustands. */
  load(): void {
    this.loading = true;
    this.loadError = null;
    this.profileService.getProfile<Profile>().subscribe({
      next: (p) => { this.profile = p; this.savedEmail = p?.email ?? null; this.loading = false; },
      error: (err) => { this.loadError = err; this.loading = false; }
    });
  }


  save(): void {
    if (!this.profile) return;
    // Ein E-Mail-WECHSEL (auch Erst-Setzen/Entfernen) braucht das aktuelle Passwort, sonst 403.
    // Unter Impersonation sperrt der Server die Adresse ohnehin — dort gibt es kein Feld.
    const askPassword = !this.auth.isImpersonating
      && emailAnchorChanged(this.savedEmail, this.profile.email);
    if (askPassword && !this.currentPassword) {
      this.snackbar.info(this.translate.instant('profile.emailPasswordRequired'));
      return;
    }
    this.saving = true;
    this.profileService.updateProfile<Profile>({
      email: this.profile.email ?? '',
      // Nur bei einem Wechsel: bei unveraenderter Adresse hat das Passwort im Body nichts zu suchen.
      ...(askPassword ? { currentPassword: this.currentPassword } : {}),
      firstName: this.profile.firstName,
      lastName: this.profile.lastName,
      displayName: this.profile.displayName,
      fideId: this.profile.fideId,
      chessResultsId: this.profile.chessResultsId,
      chessComUsername: this.profile.chessComUsername,
      lichessUsername: this.profile.lichessUsername
    }).subscribe({
      next: (p) => {
        this.profile = p;
        this.savedEmail = p?.email ?? null;
        this.currentPassword = '';
        this.saving = false;
        this.snackbar.success(this.translate.instant('profile.saved'));
      },
      error: (err) => {
        this.saving = false;
        // 403 bei einem Wechsel = Passwort falsch (leer faengt die Pruefung oben ab); die
        // Impersonations-403 faellt nicht hierher (askPassword ist dort false).
        const passwordRejected = err?.status === 403 && askPassword;
        if (passwordRejected) this.currentPassword = '';
        const key = passwordRejected ? 'profile.emailPasswordWrong'
          : err?.status === 409 ? 'profile.emailTaken'
          : err?.status === 400 ? 'profile.emailInvalid'
          : 'profile.saveFailed';
        this.snackbar.info((err?.status === 429 && apiErrorCodeText(err, this.translate)) || this.translate.instant(key));
      }
    });
  }

  unlinkDiscord(): void {
    if (!this.profile) return;
    this.unlinking = true;
    this.discordLink.unlink().subscribe({
      next: () => {
        if (this.profile) { this.profile.discordId = null; this.profile.discordUsername = null; }
        this.unlinking = false;
        this.snackbar.success(this.translate.instant('profile.discord.unlinked'));
      },
      error: () => {
        this.unlinking = false;
        this.snackbar.info(this.translate.instant('profile.discord.linkFailed'));
      }
    });
  }
}
