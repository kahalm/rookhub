import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatRadioModule } from '@angular/material/radio';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, map } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { RepertoireTrainingService } from './repertoire-training.service';
import {
  AskScope, DEFAULT_LINE_ORDER, LearnOrder, LineOrder, LineTies, availableLineOrders, effectiveLineOrder, hasOpenTies, lineOrderHintKey, lineOrderLabelKey,
  parseLineOrder, readLearnOrder, readLegacyFrequencyOrder, readLineTies, readAskScope, saveAskScope, saveLearnOrder, saveLineTies,
} from './repertoire-line-order';
import { updateRepertoireOfflineSettings } from './repertoire-offline.util';

export interface TrainOrderDialogData {
  repertoireId: number;
  /** Name des Repertoires — kleine Zeile unter dem Titel (DESIGN 5.6: Titel kurz, lange Namen darunter). */
  repertoireName?: string | null;
  /** Die geltende Reihenfolge, wenn der Aufrufer sie schon kennt (Trainer); sonst holt der Dialog sie vom Server. */
  current?: LineOrder;
  /** Nur zusammen mit `current`: das Repertoire wird gegen seinen gespeicherten Gegner trainiert — dann steht auch
   *  „Nach dem Gegner" zur Wahl. Lädt der Dialog selbst, sagt es ihm der Server (`hasOpponent`). */
  hasOpponent?: boolean;
}

/** Den Dialog öffnen — EIN Baustein für Trainer, Linienleiste der Detailseite und ⋮ der Repertoire-Karte.
 *  Ergebnis: die gespeicherte Reihenfolge, `undefined` nach Abbrechen. */
export function openTrainOrderDialog(dialog: MatDialog, data: TrainOrderDialogData): Observable<LineOrder | undefined> {
  return dialog.open<TrainOrderDialogComponent, TrainOrderDialogData, unknown>(TrainOrderDialogComponent, {
    data, width: '440px', maxWidth: '94vw', autoFocus: 'dialog',
  }).afterClosed().pipe(
    // „Abbrechen" (mat-dialog-close) schließt mit '', Esc/Klick daneben mit undefined — beides heißt: nichts gewählt.
    map(result => parseLineOrder(result) ?? undefined),
  );
}

/**
 * „Reihenfolge im Training" (0.996.0): in welcher Reihenfolge der Trainer die Linien DIESES Repertoires bringt — eine
 * Wahl aus `LINE_ORDERS` („Nach dem Gegner" nur mit gespeichertem Gegner), je Nutzer und Repertoire am Server gespeichert (gilt auf allen Geräten, auch für ein
 * geteiltes fremdes Repertoire). Gespeichert wird erst mit „Speichern"; scheitert das, bleibt der Dialog offen und eine
 * Snackbar sagt es — nie ein vorgetäuschtes „gespeichert".
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-train-order-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatButtonToggleModule, MatRadioModule, MatProgressSpinnerModule, TranslatePipe, LoadErrorComponent],
  template: `
    <h2 mat-dialog-title>{{ 'repertoire.trainOrder.title' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      @if (data.repertoireName) {
        <p class="subtitle">{{ data.repertoireName }}</p>
      }
      @if (loading()) {
        <div class="load"><mat-spinner diameter="32"></mat-spinner></div>
      } @else if (loadError() !== null) {
        <!-- Ohne den Stand vom Server keine Auswahl: sonst sähe die Vorgabe wie die gespeicherte Wahl aus. -->
        <app-load-error [error]="loadError()" (retry)="load()" />
      } @else {
        <mat-radio-group class="orders" [value]="selected()" (change)="selected.set($event.value)"
                         [attr.aria-label]="'repertoire.trainOrder.title' | translate">
          @for (o of orders(); track o) {
            <mat-radio-button [value]="o" [attr.data-order]="o">
              <span class="name">{{ labelKey(o) | translate }}</span>
              <span class="hint">{{ hintKey(o) | translate }}</span>
            </mat-radio-button>
          }
        </mat-radio-group>
        @if (openTies()) {
          <div class="ties open-ties">
            <span id="tiesLabel">{{ 'repertoire.trainOrder.ties' | translate }}</span>
            <mat-button-toggle-group [value]="ties()" (change)="ties.set($event.value)" hideSingleSelectionIndicator="true" aria-labelledby="tiesLabel">
              <mat-button-toggle value="random">{{ 'repertoire.trainOrder.tiesRandom' | translate }}</mat-button-toggle>
              <mat-button-toggle value="repertoire">{{ 'repertoire.trainOrder.tiesRepertoire' | translate }}</mat-button-toggle>
            </mat-button-toggle-group>
          </div>
        }
        <div class="ties ask-scope">
          <span id="askLabel">{{ 'repertoire.trainOrder.ask' | translate }}</span>
          <mat-button-toggle-group [value]="ask()" (change)="ask.set($event.value)" hideSingleSelectionIndicator="true" aria-labelledby="askLabel">
            <mat-button-toggle value="line">{{ 'repertoire.trainOrder.askLine' | translate }}</mat-button-toggle>
            <mat-button-toggle value="position">{{ 'repertoire.trainOrder.askPosition' | translate }}</mat-button-toggle>
          </mat-button-toggle-group>
          @if (ask() === 'position') { <p class="hint ask-hint">{{ 'repertoire.trainOrder.askPositionHint' | translate }}</p> }
        </div>
        <div class="ties learn-order">
          <span id="learnOrderLabel">{{ 'repertoire.trainOrder.learn' | translate }}</span>
          <mat-button-toggle-group [value]="learn()" (change)="learn.set($event.value)" hideSingleSelectionIndicator="true" aria-labelledby="learnOrderLabel">
            <mat-button-toggle value="same">{{ 'repertoire.trainOrder.learnSame' | translate }}</mat-button-toggle>
            <mat-button-toggle value="repertoire">{{ 'repertoire.trainOrder.tiesRepertoire' | translate }}</mat-button-toggle>
          </mat-button-toggle-group>
        </div>
        <p class="hint scope">{{ 'repertoire.trainOrder.scope' | translate }}</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      @if (!loading() && loadError() === null) {
        <button mat-flat-button color="primary" class="save" (click)="save()" [disabled]="saving()">
          {{ 'common.save' | translate }}
        </button>
      }
    </mat-dialog-actions>
  `,
  styles: [`
    .load { display: flex; justify-content: center; padding: 24px; }
    .subtitle { margin: 0 0 8px; font-size: .9rem; color: var(--mat-sys-on-surface-variant);
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .orders { display: flex; flex-direction: column; gap: 4px; }
    /* Name und Erklärsatz untereinander; die Zeile ist als Ganzes das Tippziel (mind. 44 px). */
    .orders mat-radio-button { min-height: 44px; }
    .name { display: block; }
    /* Im Dialog ist currentColor schon on-surface-variant (DESIGN 5.6) — der Hinweis nimmt den Ton direkt. */
    .hint { display: block; color: var(--mat-sys-on-surface-variant); font-size: .85rem; line-height: 1.3; white-space: normal; }
    .scope { margin: 12px 0 0; }
    .ask-hint { flex-basis: 100%; margin: 0; }
    .ties { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; margin-top: 12px; }
  `],
})
export class TrainOrderDialogComponent implements OnInit {
  readonly data = inject<TrainOrderDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<TrainOrderDialogComponent, LineOrder>>(MatDialogRef);
  private readonly training = inject(RepertoireTrainingService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  /** Die wählbaren Reihenfolgen — „Nach dem Gegner" nur für ein Repertoire mit gespeichertem Gegner. */
  readonly orders = signal<LineOrder[]>(availableLineOrders(false));
  readonly loading = signal(true);
  readonly loadError = signal<unknown>(null);
  readonly saving = signal(false);
  readonly selected = signal<LineOrder>(DEFAULT_LINE_ORDER);

  readonly ties = signal<LineTies>(readLineTies());
  readonly ask = signal<AskScope>(readAskScope());
  readonly learn = signal<LearnOrder>(readLearnOrder());
  readonly openTies = computed(() => hasOpenTies(this.selected(), this.orders().includes('opponent')));

  labelKey(o: LineOrder): string { return lineOrderLabelKey(o); }
  hintKey(o: LineOrder): string { return lineOrderHintKey(o); }

  ngOnInit(): void {
    if (this.data.current) {
      this.orders.set(availableLineOrders(!!this.data.hasOpponent));
      this.selected.set(this.data.current);
      this.loading.set(false);
    } else {
      this.load();
    }
  }

  /** Den gespeicherten Stand holen (Liste/Detailseite kennen ihn nicht) — vorgewählt ist, was im Trainer gilt. */
  load(): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.training.getConfig(this.data.repertoireId).subscribe({
      next: cfg => {
        const hasOpponent = !!cfg?.hasOpponent;
        this.orders.set(availableLineOrders(hasOpponent));
        this.selected.set(effectiveLineOrder(cfg?.lineOrder, readLegacyFrequencyOrder(), hasOpponent));
        this.loading.set(false);
      },
      error: err => { this.loadError.set(err ?? true); this.loading.set(false); },
    });
  }

  save(): void {
    if (this.saving()) return;
    const order = this.selected(), ties = this.ties(), learn = this.learn(), ask = this.ask();
    this.saving.set(true);
    this.training.setLineOrder(this.data.repertoireId, order).subscribe({
      next: () => {
        if (ties !== readLineTies()) saveLineTies(ties);
        if (learn !== readLearnOrder()) saveLearnOrder(learn);
        if (ask !== readAskScope()) saveAskScope(ask);
        updateRepertoireOfflineSettings(this.data.repertoireId, { lineOrder: order });   // No-op ohne Offline-Kopie
        this.snackbar.success(this.translate.instant('repertoire.trainOrder.saved'));
        this.ref.close(order);
      },
      error: () => {
        this.saving.set(false);
        this.snackbar.warn(this.translate.instant('repertoire.trainOrder.saveFailed'));
      },
    });
  }
}
