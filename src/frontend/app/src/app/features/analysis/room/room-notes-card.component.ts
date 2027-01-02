import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { RoomComment, roomColor } from './analysis-room.models';

/** Zug-Symbole, die man im Raum setzen kann (wie Analysebrett/Kalkulations-Modus; Stellungsbewertungen bleiben dort). */
export const ROOM_GLYPHS = ['!!', '!', '!?', '?!', '?', '??'] as const;
/** Kommentarlänge — wie der Server (`RoomNotes.MaxCommentLength`). */
export const ROOM_COMMENT_MAX = 500;

/**
 * „Anmerkungen“ im Analyseraum (Phase 2): Zug-Symbol, Kommentare mit Autor und Zeit zur Stellung auf dem Brett, eigene
 * bzw. (Leitung/Besitz) alle Formen dort löschen. Reine Darstellung, die Seite schickt die Operationen.
 */
@Component({
  selector: 'app-room-notes-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, FormsModule, MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective],
  template: `
    <section class="notes-card" [attr.aria-label]="'analysisRoom.notes.title' | translate">
      @if (canEdit() && !isRoot()) {
        <div class="glyphs" role="group" [attr.aria-label]="'analysisRoom.notes.glyphs' | translate">
          @for (g of glyphs; track g) {
            <button type="button" class="glyph" [class.on]="glyph() === g" [attr.aria-pressed]="glyph() === g"
                    (click)="glyphPicked.emit(glyph() === g ? '' : g)">{{ g }}</button>
          }
        </div>
      }

      @if (canEdit()) {
        <form class="write" (ngSubmit)="submit()">
          <input type="text" name="comment" [(ngModel)]="draft" [maxlength]="max"
                 [placeholder]="'analysisRoom.notes.placeholder' | translate"
                 [attr.aria-label]="'analysisRoom.notes.placeholder' | translate" />
          <button mat-stroked-button type="submit" [disabled]="!draft.trim()">{{ 'analysisRoom.notes.add' | translate }}</button>
        </form>
      }

      @if (comments().length > 0) {
        <ul class="comments">
          @for (c of comments(); track c.id) {
            <li class="comment">
              <div class="meta">
                <span class="dot" [style.background-color]="color(c)" aria-hidden="true"></span>
                <strong class="author">{{ c.name || ('analysisRoom.deletedAccount' | translate) }}</strong>
                <span class="when">{{ c.at | date:'short' }}@if (c.edited) { · {{ 'analysisRoom.notes.edited' | translate }}}</span>
                @if (mayEdit()(c) && editing() !== c.id) {
                  <span class="spacer"></span>
                  <button mat-icon-button type="button" class="small" (click)="startEdit(c)"
                          [appIconLabel]="'analysisRoom.notes.edit' | translate"><mat-icon>edit</mat-icon></button>
                  <button mat-icon-button type="button" class="small" (click)="remove.emit(c.id)"
                          [appIconLabel]="'analysisRoom.notes.delete' | translate"><mat-icon>delete_outline</mat-icon></button>
                }
              </div>
              @if (editing() === c.id) {
                <form class="write" (ngSubmit)="saveEdit(c)">
                  <input type="text" name="edit" [(ngModel)]="editText" [maxlength]="max" required
                         [attr.aria-label]="'analysisRoom.notes.edit' | translate" />
                  <button mat-button type="submit" [disabled]="!editText.trim()">{{ 'common.save' | translate }}</button>
                  <button mat-button type="button" (click)="editing.set(null)">{{ 'common.cancel' | translate }}</button>
                </form>
              } @else {
                <p class="text">{{ c.text }}</p>
              }
            </li>
          }
        </ul>
      } @else if (!canEdit()) {
        <p class="muted">{{ 'analysisRoom.notes.none' | translate }}</p>
      }

      @if (canEdit()) {
        @if (hasMyShapes() || (mayModerate() && hasShapes())) {
          <div class="shape-actions">
            @if (hasMyShapes()) {
              <button mat-button type="button" (click)="clearMine.emit()"><mat-icon>backspace</mat-icon> {{ 'analysisRoom.notes.clearMine' | translate }}</button>
            }
            @if (mayModerate() && hasShapes()) {
              <button mat-button type="button" (click)="clearAll.emit()"><mat-icon>layers_clear</mat-icon> {{ 'analysisRoom.notes.clearAll' | translate }}</button>
            }
          </div>
        }
        <p class="hint draw-hint">{{ 'analysisRoom.notes.drawHint' | translate }}</p>
      }
    </section>
  `,
  styles: [`
    :host { display: block; }
    .notes-card { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding: 6px 8px; border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 10px; }
    .glyphs { display: flex; flex-wrap: wrap; }
    .glyph { min-width: 32px; min-height: 32px; padding: 2px 6px; border-radius: 6px; font: inherit; font-weight: 600;
      border: 1px solid transparent; background: transparent; color: inherit; cursor: pointer; }
    .glyph:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
    .glyph.on { background: var(--mat-sys-primary); border-color: var(--mat-sys-primary); color: var(--mat-sys-on-primary); }
    .comments { list-style: none; margin: 0; padding: 0 4px; display: flex; flex: 1 0 100%; box-sizing: border-box; flex-direction: column; gap: 4px; max-height: 30vh; overflow-y: auto; }
    .meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: .85rem; min-height: 32px; }
    .meta .spacer { flex: 1; }
    .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
    .when { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .text { margin: 2px 0 0 16px; overflow-wrap: anywhere; white-space: pre-wrap; }
    .small { --mdc-icon-button-state-layer-size: 32px; width: 32px; height: 32px; padding: 4px; }
    .write { display: flex; flex: 1 1 220px; min-width: 0; gap: 6px; align-items: center; }
    .write input { flex: 1 1 0; min-width: 0; min-height: 36px; box-sizing: border-box; padding: 6px 8px; border-radius: 4px;
      border: 1px solid color-mix(in srgb, currentColor 30%, transparent); background: transparent; color: inherit; font: inherit; }
    .shape-actions { display: flex; flex-wrap: wrap; gap: 4px; }
    .hint, .muted { flex: 1 0 100%; margin: 0; color: var(--mat-sys-on-surface-variant); font-size: .85rem; }
    :host-context(html.eink) .dot { border: 1px solid black; }
    @media (pointer: coarse) {
      .glyph { min-width: 44px; min-height: 44px; }
      .write input { min-height: 44px; }
      .small { width: 44px; height: 44px; }
      .draw-hint { display: none; }   /* rechte Maustaste nötig (DESIGN 5.11) */
    }
  `],
})
export class RoomNotesCardComponent {
  readonly isRoot = input(false);
  readonly glyph = input<string | null>(null);
  readonly comments = input<RoomComment[]>([]);
  readonly colors = input<Record<string, number>>({});
  readonly canEdit = input(false);
  readonly mayModerate = input(false);
  readonly mayEdit = input<(c: RoomComment) => boolean>(() => false);
  readonly hasMyShapes = input(false);
  readonly hasShapes = input(false);

  readonly glyphPicked = output<string>();
  readonly add = output<string>();
  readonly edit = output<{ id: string; text: string }>();
  readonly remove = output<string>();
  readonly clearMine = output<void>();
  readonly clearAll = output<void>();

  readonly glyphs = ROOM_GLYPHS;
  readonly max = ROOM_COMMENT_MAX;
  draft = '';
  editText = '';
  readonly editing = signal<string | null>(null);

  color(c: RoomComment): string { return roomColor(this.colors()[c.by]); }

  submit(): void {
    const text = this.draft.trim();
    if (!text) return;
    this.add.emit(text);
    this.draft = '';
  }

  startEdit(c: RoomComment): void {
    this.editText = c.text;
    this.editing.set(c.id);
  }

  saveEdit(c: RoomComment): void {
    const text = this.editText.trim();
    if (!text) return;
    this.edit.emit({ id: c.id, text });
    this.editing.set(null);
  }
}
