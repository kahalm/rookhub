import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { CountPipe } from '../../../shared/format/count';
import { PLAN_NOTE_MAX, PLAN_POSITIONS_MAX, PLAN_TEXT_MAX, PlanChapter, PlanSpot, SavedPlanRule } from './plans.models';
import { PlanOwnDrafts } from './plan-own-drafts.store';
import { PlanPins } from './plan-pins.store';
import { PlanRuleSpotsComponent } from './plan-rule-spots.component';
import { PlanSavedStore } from './plan-saved.store';
import { PlanSpotCardComponent } from './plan-spot-card.component';
import { spotOfPlacement } from './plans.util';

/**
 * Eigene Merkregel ohne Vorschlag: selbst geschriebener Satz, Notiz und angehängte Bretter als Belege. Ohne `item` das
 * Formular für eine neue; was darin steht, hält `PlanOwnDrafts`. Belege kommen von den angepinnten Brettern der Seite.
 */
@Component({
  selector: 'app-plan-own-rule',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslatePipe, CountPipe,
    PlanRuleSpotsComponent, PlanSpotCardComponent],
  template: `
    <div class="box">
      @if (item(); as s) {
        @if (!editing()) {
          <p class="sentence">{{ s.text }}</p>
          @if (s.rule; as r) {
            @if (r.hits < r.total) {
              <p class="gone">{{ 'plans.own.boardsLeft' | translate: { hits: r.hits | count, total: r.total | count } }}</p>
            }
            @if (s.note) { <p class="note">{{ s.note }}</p> }
            <app-plan-rule-spots [chapter]="chapter()" [rule]="r">
              <button mat-button type="button" (click)="edit(s)"><mat-icon>edit</mat-icon>{{ 'common.edit' | translate }}</button>
              <button mat-button type="button" [disabled]="store.locked(s.key)" (click)="remove(s)">
                <mat-icon>delete</mat-icon>{{ 'common.delete' | translate }}
              </button>
            </app-plan-rule-spots>
          }
        }
      }
      @if (draft(); as d) {
        <form class="edit" (ngSubmit)="save()">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ 'plans.own.text' | translate }}</mat-label>
            <input matInput name="text" required [ngModel]="d.text" (ngModelChange)="patch({ text: $event })" [maxlength]="textMax">
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ 'plans.saved.note' | translate }}</mat-label>
            <textarea matInput name="note" rows="2" [ngModel]="d.note" (ngModelChange)="patch({ note: $event })" [maxlength]="noteMax"></textarea>
          </mat-form-field>
          @if (boards().length) {
            <div class="cards">
              @for (b of boards(); track b.placement) {
                <div class="attached">
                  @if (b.spot; as spot) { <app-plan-spot-card [chapter]="chapter()" [spot]="spot" /> }
                  @else { <p class="gone">{{ 'plans.own.boardGone' | translate }}</p> }
                  <button mat-button type="button" class="detach" (click)="detach(b.placement)">{{ 'plans.own.detach' | translate }}</button>
                </div>
              }
            </div>
          }
          <div class="attach">
            <button mat-stroked-button type="button" [disabled]="!attachable().length" (click)="attach()">
              <mat-icon>push_pin</mat-icon>{{ 'plans.own.attach' | translate: { count: attachable().length | count } }}
            </button>
            @if (!attachable().length) { <span class="hint">{{ attachHint() | translate: { max: positionsMax } }}</span> }
          </div>
          <div class="edit-actions">
            <button mat-flat-button color="primary" type="submit" [disabled]="!d.text.trim() || store.locked(d.key)">{{ 'common.save' | translate }}</button>
            <button mat-button type="button" (click)="cancel()">{{ 'common.cancel' | translate }}</button>
          </div>
          @if (!d.text.trim()) { <span class="hint required" role="status">{{ 'plans.own.textRequired' | translate }}</span> }
        </form>
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .box {
      margin: 8px 0; padding: 10px 12px; border-radius: 8px; border-left: 4px solid var(--rh-success);
      background: color-mix(in srgb, var(--rh-success) 12%, transparent);
    }
    .sentence { margin: 0; font-weight: 500; overflow-wrap: anywhere; }
    .note { margin: 6px 0 0; white-space: pre-line; overflow-wrap: anywhere; }
    .gone { margin: 4px 0 0; font-size: 13px; color: var(--rh-warn); }
    .edit { display: flex; flex-direction: column; gap: 10px; max-width: 860px; }
    .edit mat-form-field { max-width: 640px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 199px)); gap: 10px; }
    .attach { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
    .hint { font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .edit-actions { display: flex; gap: 8px; }
    @media (max-width: 599.98px) { .cards { grid-template-columns: repeat(2, minmax(0, 199px)); } }
  `],
})
export class PlanOwnRuleComponent {
  readonly chapter = input.required<PlanChapter>();
  readonly item = input<SavedPlanRule | null>(null);

  protected readonly store = inject(PlanSavedStore);
  private readonly drafts = inject(PlanOwnDrafts);
  private readonly pins = inject(PlanPins);
  private readonly confirm = inject(ConfirmService);

  readonly textMax = PLAN_TEXT_MAX;
  readonly noteMax = PLAN_NOTE_MAX;
  readonly positionsMax = PLAN_POSITIONS_MAX;
  readonly draft = computed(() => this.drafts.get(this.chapter().chapter, this.item()));
  readonly editing = computed(() => this.draft() !== null);
  readonly positions = computed<readonly string[]>(() => this.draft()?.positions ?? []);

  readonly boards = computed(() => this.positions().map(placement => ({ placement, spot: spotOfPlacement(this.chapter(), placement) })));
  /** Angepinnte Bretter, die noch nicht angehängt sind (bis zur Obergrenze). */
  readonly attachable = computed(() => {
    const have = this.positions();
    const pinned = this.pins.pins().map((p: Pick<PlanSpot, 'line' | 'ply'>) => this.chapter().lines[p.line]?.moves[p.ply]?.fen);
    return [...new Set(pinned)].filter((f): f is string => !!f && !have.includes(f)).slice(0, Math.max(0, PLAN_POSITIONS_MAX - have.length));
  });

  /** Warum es nichts anzuhängen gibt. */
  readonly attachHint = computed(() => this.positions().length >= PLAN_POSITIONS_MAX ? 'plans.own.attachFull'
    : this.pins.pins().length > 0 ? 'plans.own.attachAll' : 'plans.own.attachHint');

  edit(s: SavedPlanRule): void { this.drafts.open(this.chapter().chapter, s); }
  patch(change: { text?: string; note?: string; positions?: readonly string[] }): void { this.drafts.patch(this.chapter().chapter, this.item(), change); }

  attach(): void { this.patch({ positions: [...this.positions(), ...this.attachable()] }); }
  detach(placement: string): void { this.patch({ positions: this.positions().filter(p => p !== placement) }); }

  save(): void {
    const draft = this.draft();
    const text = draft?.text.trim();
    if (!draft || !text) return;
    // Kapitel und Regel von jetzt: Kommt die Antwort nach einem Kapitelwechsel, schließt sie trotzdem dieses Formular.
    const chapter = this.chapter().chapter;
    const item = this.item();
    this.store.save(draft.key, { dismissed: false, text, note: draft.note.trim() || null, positions: [...draft.positions] },
      () => this.drafts.close(chapter, item));
  }

  cancel(): void { this.drafts.close(this.chapter().chapter, this.item()); }

  /** Mit Rückfrage: anders als beim Lösen eines Vorschlags ist der eigene Satz danach weg. */
  remove(s: SavedPlanRule): void {
    this.confirm.ask('plans.own.deleteConfirm').subscribe(ok => { if (ok) this.store.release(s); });
  }
}
