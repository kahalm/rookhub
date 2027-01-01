import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe } from '@ngx-translate/core';
import { Observable } from 'rxjs';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import {
  DEFAULT_EXPLORER_SETTINGS, ExplorerDatabase, ExplorerSettings, ExplorerSource, ExplorerSources, MAX_THRESHOLD_PERCENT,
  MIN_THRESHOLD_PERCENT, clampThreshold,
} from './repertoire-explorer.service';
import {
  RATING_OPEN, offeredRatings, offeredSpeeds, rangeOfRatings, ratingUpper, ratingsFromRange,
} from './explorer-rating-range';

export interface ExplorerSettingsDialogData {
  settings: ExplorerSettings;
  /** Was der Server anbietet; ohne lokalen Explorer gibt es keine Quellenwahl. */
  sources: ExplorerSources | null;
}

/** Dialog öffnen — Ergebnis: die neue Auswahl, `undefined` nach Abbrechen. Gespeichert wird beim Aufrufer. */
export function openExplorerSettingsDialog(dialog: MatDialog, data: ExplorerSettingsDialogData): Observable<ExplorerSettings | undefined> {
  return dialog.open<ExplorerSettingsDialogComponent, ExplorerSettingsDialogData, ExplorerSettings>(ExplorerSettingsDialogComponent, {
    data, width: '440px', maxWidth: '94vw', autoFocus: 'dialog',
  }).afterClosed();
}

/**
 * Einstellungen des Lochfinders (1.061.0): Quelle, Datenbank, Elo-Bereich von–bis, Tempo, Grenzwert. Es ist DIESELBE
 * Auswahl (`rookhub_explorer_settings`, je Gerät), mit der „Häufigste zuerst“ im Trainer, die Beliebtheit im Baum und
 * der Explorer am Analysebrett rechnen — das sagt der Satz unter den Feldern.
 *
 * Elo: der Explorer kennt nur Stufen; „von“ = Untergrenze einer Stufe, „bis“ = Untergrenze der nächsten
 * (`explorer-rating-range.ts`). Meisterpartien lassen sich weder nach Elo noch nach Tempo filtern (der Masters-Endpunkt
 * hat dafür keine Parameter, nur Jahre) — dort steht stattdessen ihre feste Grenze (Brettpartien ab Elo 2200).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-explorer-settings-dialog',
  standalone: true,
  imports: [
    FormsModule, MatDialogModule, MatButtonModule, MatButtonToggleModule, MatChipsModule, MatFormFieldModule, MatInputModule,
    MatSelectModule, TranslatePipe, HelpHintComponent,
  ],
  template: `
    <h2 mat-dialog-title>{{ 'repertoire.holes.settings.title' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      @if (data.sources?.local) {
        <div class="row">
          <!-- Das ? gehört zur Beschriftung und hängt an ihr (DESIGN 5.11) — am Handy rutschte es sonst allein in die nächste Zeile. -->
          <span class="row-label">{{ 'repertoire.holes.source' | translate }}@if (source() === 'local') {<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'repertoire.holes.localHint' | translate" /></span>}</span>
          <mat-button-toggle-group class="source" [value]="source()" (change)="setSource($event.value)" hideSingleSelectionIndicator="true"
                                   [attr.aria-label]="'repertoire.holes.source' | translate">
            <mat-button-toggle value="online">{{ 'repertoire.holes.sourceOnline' | translate }}</mat-button-toggle>
            <mat-button-toggle value="local">{{ 'repertoire.holes.sourceLocal' | translate }}</mat-button-toggle>
          </mat-button-toggle-group>
        </div>
      }
      <div class="row">
        <span class="row-label">{{ 'repertoire.holes.database' | translate }}</span>
        <mat-button-toggle-group class="database" [value]="database()" (change)="database.set($event.value)" hideSingleSelectionIndicator="true"
                                 [attr.aria-label]="'repertoire.holes.database' | translate">
          <mat-button-toggle value="lichess">{{ 'repertoire.holes.dbLichess' | translate }}</mat-button-toggle>
          <mat-button-toggle value="masters">{{ 'repertoire.holes.dbMasters' | translate }}</mat-button-toggle>
        </mat-button-toggle-group>
      </div>

      @if (database() === 'lichess') {
        <div class="elo" role="group" [attr.aria-label]="'repertoire.holes.ratings' | translate">
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="elo-from">
            <mat-label>{{ 'repertoire.holes.settings.eloFrom' | translate }}</mat-label>
            <mat-select [value]="from()" (selectionChange)="setFrom($event.value)">
              @for (r of ratings(); track r) {
                <mat-option [value]="r">{{ r === 0 ? ('repertoire.holes.settings.eloOpen' | translate) : r }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <span class="dash" aria-hidden="true">–</span>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="elo-to">
            <mat-label>{{ 'repertoire.holes.settings.eloTo' | translate }}</mat-label>
            <mat-select [value]="to()" (selectionChange)="to.set($event.value)">
              @for (u of toOptions(); track u) {
                <mat-option [value]="u">{{ u === open ? ('repertoire.holes.settings.eloOpen' | translate) : u }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        </div>
        <p class="hint">{{ 'repertoire.holes.settings.eloHint' | translate }}</p>
        <div class="speeds">
          <span class="row-label">{{ 'repertoire.holes.speeds' | translate }}</span>
          <mat-chip-listbox [multiple]="true" [value]="speeds()" (change)="setSpeeds($event.value)"
                            [attr.aria-label]="'repertoire.holes.speeds' | translate">
            @for (s of speedOptions(); track s) {
              <mat-chip-option [value]="s">{{ 'repertoire.holes.speed.' + s | translate }}</mat-chip-option>
            }
          </mat-chip-listbox>
        </div>
      } @else {
        <p class="hint masters">{{ 'repertoire.holes.settings.mastersHint' | translate }}</p>
      }

      <div class="row">
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="threshold">
          <mat-label>{{ 'repertoire.holes.threshold' | translate }}</mat-label>
          <input matInput type="number" [min]="minThreshold" [max]="maxThreshold" step="0.1"
                 [ngModel]="threshold()" (ngModelChange)="setThreshold($event)" />
          <span matTextSuffix>%</span>
        </mat-form-field>
        <app-help-hint [text]="'repertoire.holes.thresholdHelp' | translate" />
      </div>
      <p class="hint scope">{{ 'repertoire.holes.settings.scope' | translate }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (!canSave()) {
        <span class="why" role="status">{{ 'repertoire.holes.settings.noSpeed' | translate }}</span>
      }
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" class="save" (click)="save()" [disabled]="!canSave()">
        {{ 'common.save' | translate }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [`
    .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
    .row-label { font-size: 13px; min-width: 72px; white-space: nowrap; color: var(--mat-sys-on-surface-variant); }
    @media (max-width: 599.98px) { .row > .row-label { flex: 0 0 100%; } }
    .elo { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
    .elo mat-form-field { flex: 1 1 0; min-width: 0; }
    .dash { color: var(--mat-sys-on-surface-variant); }
    .speeds { display: flex; flex-direction: column; gap: 4px; margin: 8px 0 12px; }
    .threshold { width: 140px; }
    .hint { margin: 4px 0 8px; font-size: 12px; color: var(--mat-sys-on-surface-variant); }
    .hint.masters { margin-bottom: 12px; }
  `],
})
export class ExplorerSettingsDialogComponent {
  readonly data = inject<ExplorerSettingsDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<ExplorerSettingsDialogComponent, ExplorerSettings>>(MatDialogRef);

  readonly open = RATING_OPEN;
  readonly minThreshold = MIN_THRESHOLD_PERCENT;
  readonly maxThreshold = MAX_THRESHOLD_PERCENT;

  readonly source = signal<ExplorerSource>(this.data.settings.source);
  readonly database = signal<ExplorerDatabase>(this.data.settings.database);
  readonly from = signal(0);
  readonly to = signal(RATING_OPEN);
  readonly speeds = signal<string[]>([...this.data.settings.speeds]);
  readonly threshold = signal<number>(this.data.settings.thresholdPercent);

  readonly ratings = computed(() => offeredRatings(this.source(), this.data.sources));
  readonly speedOptions = computed(() => offeredSpeeds(this.source(), this.data.sources));
  /** „Bis“: Obergrenzen der angebotenen Stufen über „von“. */
  readonly toOptions = computed(() => this.ratings().map(ratingUpper).filter(u => u > this.from()));
  readonly canSave = computed(() => this.database() === 'masters' || this.speeds().length > 0);

  constructor() {
    const { from, to } = rangeOfRatings(this.data.settings.ratings, this.ratings());
    this.from.set(from);
    this.to.set(to);
  }

  setSource(source: ExplorerSource): void {
    const before = ratingsFromRange(this.from(), this.to(), this.ratings());
    this.source.set(source);
    // Lokal gibt es nur einen Teil der Stufen/Tempi — die Auswahl darauf schneiden, leer → die Vorgabe darin.
    const offered = this.ratings();
    let ratings = before.filter(r => offered.includes(r));
    if (!ratings.length) ratings = DEFAULT_EXPLORER_SETTINGS.ratings.filter(r => offered.includes(r));
    const { from, to } = rangeOfRatings(ratings, offered);
    this.from.set(from);
    this.to.set(to);
    const speedOffer = this.speedOptions();
    const speeds = this.speeds().filter(s => speedOffer.includes(s));
    this.speeds.set(speeds.length ? speeds : DEFAULT_EXPLORER_SETTINGS.speeds.filter(s => speedOffer.includes(s)));
  }

  setFrom(from: number): void {
    this.from.set(from);
    if (this.to() <= from) this.to.set(ratingUpper(from));
  }

  setSpeeds(value: string[] | null): void {
    const chosen = value ?? [];
    this.speeds.set(this.speedOptions().filter(s => chosen.includes(s)));
  }

  setThreshold(v: number | string | null): void {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) this.threshold.set(n);
  }

  /** Die Auswahl, wie sie gespeichert wird. */
  result(): ExplorerSettings {
    const ratings = ratingsFromRange(this.from(), this.to(), this.ratings());
    return {
      source: this.source(),
      database: this.database(),
      ratings: ratings.length ? ratings : [this.from()],
      speeds: this.speeds(),
      thresholdPercent: clampThreshold(this.threshold()),
    };
  }

  save(): void {
    if (this.canSave()) this.ref.close(this.result());
  }
}
