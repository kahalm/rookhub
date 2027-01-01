import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { CountPipe } from '../../../shared/format/count';
import { PLAN_NOTE_MAX, PLAN_TEXT_MAX, PlanChapter, SavedPlanRule } from './plans.models';
import { PlanOwnDrafts } from './plan-own-drafts.store';
import { PlanOwnRuleComponent } from './plan-own-rule.component';
import { PlanRuleComponent } from './plan-rule.component';
import { PlanRuleSpotsComponent } from './plan-rule-spots.component';
import { PlanSavedStore } from './plan-saved.store';

/**
 * „Meine Merkregeln“ des Kapitels: eigene Regeln (`app-plan-own-rule`) und jede übernommene mit den Zahlen von heute, eigenem Wortlaut und Notiz
 * (bearbeitbar), darunter die verworfenen zum Zurückholen.
 */
@Component({
  selector: 'app-plan-saved-list',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslatePipe, CountPipe,
    PlanOwnRuleComponent, PlanRuleComponent, PlanRuleSpotsComponent],
  template: `
    <section class="mine">
        <div class="head">
          <h2>{{ 'plans.saved.title' | translate }} @if (store.kept().length) { <span class="n">{{ store.kept().length | count }}</span> }</h2>
          @if (!creating()) {
            <button mat-button type="button" class="add" [disabled]="!store.ready()" (click)="drafts.open(chapter().chapter, null)"><mat-icon>add</mat-icon>{{ 'plans.own.add' | translate }}</button>
          }
        </div>
        @if (creating()) { <app-plan-own-rule [chapter]="chapter()" /> }
        @for (s of store.kept(); track s.id) {
          @if (s.rule?.kind === 'own') {
            <app-plan-own-rule [chapter]="chapter()" [item]="s" />
          } @else if (s.rule; as r) {
            <app-plan-rule [rule]="r" [color]="chapter().color" [lineCount]="chapter().lines.length" [text]="s.text ?? null">
              @if (r.total === 0) { <p class="gone">{{ 'plans.saved.gone' | translate }}</p> }
              @let draft = drafts.get(chapter().chapter, s);
              @if (s.note && !draft) { <p class="note">{{ s.note }}</p> }
              @if (draft) {
                <form class="edit" (ngSubmit)="saveEdit(s)">
                  <mat-form-field appearance="outline" subscriptSizing="dynamic">
                    <mat-label>{{ 'plans.saved.text' | translate }}</mat-label>
                    <input matInput name="text" [ngModel]="draft.text" (ngModelChange)="patch(s, { text: $event })" [maxlength]="textMax">
                    <mat-hint>{{ 'plans.saved.textHint' | translate }}</mat-hint>
                  </mat-form-field>
                  <mat-form-field appearance="outline" subscriptSizing="dynamic">
                    <mat-label>{{ 'plans.saved.note' | translate }}</mat-label>
                    <textarea matInput name="note" rows="2" [ngModel]="draft.note" (ngModelChange)="patch(s, { note: $event })" [maxlength]="noteMax"></textarea>
                  </mat-form-field>
                  <div class="edit-actions">
                    <button mat-flat-button color="primary" type="submit" [disabled]="store.locked(s.key)">{{ 'common.save' | translate }}</button>
                    <button mat-button type="button" (click)="drafts.close(chapter().chapter, s)">{{ 'common.cancel' | translate }}</button>
                  </div>
                </form>
              } @else {
                <app-plan-rule-spots [chapter]="chapter()" [rule]="r">
                  <button mat-button type="button" (click)="startEdit(s)"><mat-icon>edit</mat-icon>{{ 'plans.saved.edit' | translate }}</button>
                  <button mat-button type="button" [disabled]="store.locked(s.key)" (click)="release(s)">
                    <mat-icon>bookmark_remove</mat-icon>{{ 'plans.saved.release' | translate }}
                  </button>
                </app-plan-rule-spots>
              }
            </app-plan-rule>
          }
        }
        @if (store.ready() && !store.kept().length && !creating()) { <p class="none">{{ 'plans.saved.empty' | translate }}</p> }
    </section>
    @if (store.dismissed().length) {
      <section class="dismissed">
        <button mat-button type="button" [attr.aria-expanded]="showDismissed()" (click)="showDismissed.set(!showDismissed())">
          <mat-icon>{{ showDismissed() ? 'expand_less' : 'expand_more' }}</mat-icon>
          {{ 'plans.saved.dismissedCount' | translate: { count: store.dismissed().length | count } }}
        </button>
        @if (showDismissed()) {
          @for (s of store.dismissed(); track s.id) {
            @if (s.rule; as r) {
              <app-plan-rule class="off" [rule]="r" [color]="chapter().color" [lineCount]="chapter().lines.length">
                <div class="back">
                  <button mat-button type="button" [disabled]="store.locked(s.key)" (click)="release(s)">
                    <mat-icon>undo</mat-icon>{{ 'plans.saved.restore' | translate }}
                  </button>
                </div>
              </app-plan-rule>
            }
          }
        }
      </section>
    }
  `,
  styles: [`
    :host { display: block; }
    .mine { margin-bottom: 24px; }
    .head { display: flex; flex-wrap: wrap; align-items: center; gap: 0 12px; }
    h2 { margin: 0; font-size: 1.25rem; display: flex; align-items: baseline; gap: 8px; }
    .n { font-size: 13px; font-weight: 400; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .note { margin: 6px 0 0; white-space: pre-line; overflow-wrap: anywhere; }
    .gone { margin: 4px 0 0; font-size: 13px; color: var(--rh-warn); --rh-ink: var(--rh-warn); }
    .edit { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; max-width: 640px; }
    .edit-actions { display: flex; gap: 8px; }
    .none { margin: 2px 0 8px; font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .dismissed { margin: 0 0 24px; }
    .dismissed > button { margin-left: -8px; padding-left: 12px; }   /* das Symbol steht 4 px weiter links */
    .dismissed app-plan-rule.off { border-left-color: var(--mat-sys-outline-variant); background: var(--mat-sys-surface-container); }
    .back { margin: 4px 0 -8px -12px; }
  `],
})
export class PlanSavedListComponent {
  readonly chapter = input.required<PlanChapter>();
  protected readonly store = inject(PlanSavedStore);
  protected readonly drafts = inject(PlanOwnDrafts);
  private readonly confirm = inject(ConfirmService);
  private readonly translate = inject(TranslateService);

  readonly textMax = PLAN_TEXT_MAX;
  readonly noteMax = PLAN_NOTE_MAX;
  readonly showDismissed = signal(false);
  /** Das Formular für eine neue eigene Regel steht offen. */
  readonly creating = computed(() => this.drafts.get(this.chapter().chapter, null) !== null);

  startEdit(s: SavedPlanRule): void { this.drafts.open(this.chapter().chapter, s); }
  patch(s: SavedPlanRule, change: { text?: string; note?: string }): void { this.drafts.patch(this.chapter().chapter, s, change); }

  /** Lösen löscht auch eigenen Wortlaut und Notiz, dann mit Rückfrage. */
  release(s: SavedPlanRule): void {
    if (!s.text && !s.note) { this.store.release(s); return; }
    this.confirm.ask('plans.saved.releaseConfirm', undefined, { confirm: this.translate.instant('plans.saved.release') }).subscribe(ok => { if (ok) this.store.release(s); });
  }

  /** Leerer Wortlaut heißt: wieder der vorgeschlagene Satz. */
  saveEdit(s: SavedPlanRule): void {
    const chapter = this.chapter().chapter;
    const draft = this.drafts.get(chapter, s);
    if (!draft) return;
    this.store.save(s.key, { text: draft.text.trim() || null, note: draft.note.trim() || null }, () => this.drafts.close(chapter, s));
  }
}
