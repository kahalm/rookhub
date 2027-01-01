import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { IconLabelDirective } from '../icon-label/icon-label.directive';
import { ConfirmService } from '../confirm-dialog/confirm-dialog.component';
import { keyCaps, keyText, shortcutText } from './key-label';
import { saveChosenKeys } from './shortcut-storage';
import { ChosenKeys, KeyChange, SHORTCUTS, SHORTCUT_GROUPS, ShortcutId, ShortcutsHere, changeKey, chosenKeys, defaultKey, keysOf, pressedKey } from './shortcuts';

/** Übersicht der Tasten (#89). Unter „Alle Tasten“ lässt sich je Aktion die erste Taste ändern. */
@Component({
  selector: 'app-shortcut-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconLabelDirective, MatButtonModule, MatDialogModule, MatIconModule, NgTemplateOutlet, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'shortcuts.title' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      <section class="here">
        <h3>{{ 'shortcuts.here' | translate }}</h3>
        @if (here().length) {
          <dl>
            @for (r of here(); track r.id) {
              <div class="row"><dt>{{ 'shortcuts.action.' + r.id | translate }}</dt><dd><ng-container [ngTemplateOutlet]="caps" [ngTemplateOutletContext]="{ $implicit: r.keys }" /></dd></div>
            }
          </dl>
        } @else if (later) {
          <p class="none later">{{ 'shortcuts.later.' + later.when | translate }}</p>
          <dl>
            @for (r of soon(); track r.id) {
              <div class="row"><dt>{{ 'shortcuts.action.' + r.id | translate }}</dt><dd><ng-container [ngTemplateOutlet]="caps" [ngTemplateOutletContext]="{ $implicit: r.keys }" /></dd></div>
            }
          </dl>
        } @else { <p class="none">{{ (known ? 'shortcuts.none' : 'shortcuts.unknown') | translate }}</p> }
      </section>
      <h3 class="all">{{ 'shortcuts.all' | translate }}</h3>
      <p class="how">{{ 'shortcuts.how' | translate }}</p>
      <div class="groups">
        @for (g of groups(); track g.id) {
          <section>
            <h4>{{ 'shortcuts.group.' + g.id | translate }}</h4>
            <div class="list">
              @for (r of g.rows; track r.id) {
                <div class="entry">
                  <div class="row">
                    <span class="name">{{ 'shortcuts.action.' + r.id | translate }}</span>
                    <div class="val">
                      @if (waiting() === r.id) {
                        <span class="press" role="status">{{ 'shortcuts.press' | translate }}</span>
                      } @else {
                        @if (r.changed) {
                          <button mat-icon-button type="button" class="reset" (click)="reset(r.id)" [appIconLabel]="'shortcuts.reset' | translate: { key: defaultText(r.id) }"><mat-icon>undo</mat-icon></button>
                        }
                        <button type="button" class="keys" [attr.data-id]="r.id" (click)="wait(r.id)" [title]="'shortcuts.change' | translate"
                                [attr.aria-label]="('shortcuts.action.' + r.id | translate) + ': ' + text(r.id) + '. ' + ('shortcuts.change' | translate)">
                          <ng-container [ngTemplateOutlet]="caps" [ngTemplateOutletContext]="{ $implicit: r.keys }" />
                        </button>
                      }
                    </div>
                  </div>
                  @if (question(); as q) {
                    @if (q.id === r.id) {
                      <div class="ask" role="alert">
                        <p>{{ 'shortcuts.' + q.kind | translate: q.params }}</p>
                        @if (q.next) {
                          <button mat-stroked-button type="button" class="yes" (click)="answer(true)">{{ (q.kind === 'swap' ? 'shortcuts.doSwap' : 'shortcuts.doTake') | translate }}</button>
                          <button mat-button type="button" (click)="answer(false)">{{ 'common.cancel' | translate }}</button>
                        }
                      </div>
                    }
                  }
                </div>
              }
            </div>
          </section>
        }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (anyChanged()) { <button mat-button type="button" class="reset-all" (click)="resetAll()">{{ 'shortcuts.resetAll' | translate }}</button> }
      <button mat-flat-button mat-dialog-close>{{ 'common.close' | translate }}</button>
    </mat-dialog-actions>

    <ng-template #caps let-keys>
      @for (combo of keys; track $index) {
        @if ($index) { <span class="or">{{ 'shortcuts.or' | translate }}</span> }
        <span class="combo">@for (c of combo; track $index) {@if ($index) {<span aria-hidden="true">+</span>}<kbd [attr.aria-label]="c.text && c.name ? ('shortcuts.key.' + c.name | translate) : null">{{ c.text ?? ('shortcuts.key.' + c.name | translate) }}</kbd>}</span>
      } @empty { <span class="or">{{ 'shortcuts.noKey' | translate }}</span> }
    </ng-template>
  `,
  styles: [`
    h3 { margin: 0 0 4px; font-size: 1rem; font-weight: 600; color: var(--mat-sys-on-surface); }
    h3.all { margin-top: 24px; }
    h4 { margin: 0; padding: 12px 0 4px; font-size: .875rem; font-weight: 600; color: var(--mat-sys-on-surface-variant); }
    .none, .how { margin: 0; color: var(--mat-sys-on-surface-variant); }
    .how { font-size: .875rem; }
    dl { margin: 0; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 36px; padding: 4px 0; box-sizing: border-box; }
    dl > div, .entry { border-top: 1px solid var(--mat-sys-outline-variant); }
    dl > div:first-child, .entry:first-child { border-top: 0; }
    .entry > .row { padding: 2px 0; }
    dt, .name { color: var(--mat-sys-on-surface); }
    dd, .val { flex: none; margin: 0; display: flex; justify-content: flex-end; align-items: center; gap: 6px; }
    .combo { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
    .or { font-size: .8rem; color: var(--mat-sys-on-surface-variant); }
    kbd { min-width: 28px; padding: 2px 6px; box-sizing: border-box; text-align: center; font: inherit; font-size: .85rem; color: var(--mat-sys-on-surface);
      border: 1px solid var(--mat-sys-outline); border-radius: 4px; }
    .keys { display: flex; align-items: center; gap: 6px; min-height: 32px; margin-right: -6px; padding: 2px 6px; border: 0; border-radius: 8px; background: none; color: inherit; font: inherit; cursor: pointer; }
    .keys:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
    .keys:focus-visible { outline: 2px solid var(--mat-sys-primary); }
    .press { padding: 4px 8px; border: 1px dashed var(--mat-sys-primary); border-radius: 4px; font-size: .85rem; color: var(--mat-sys-primary); }
    .reset { --mat-icon-button-state-layer-size: 32px; --mat-icon-button-icon-size: 18px; width: 32px; height: 32px; padding: 7px; }
    .ask { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 0 0 8px; }
    .ask p { flex: 1 0 100%; margin: 0; font-size: .875rem; color: var(--mat-sys-on-surface); }
    .reset-all { margin-right: auto; }
    @media (min-width: 720px) {
      .here dl, .groups { columns: 2; column-gap: 32px; }
      .here dl > div, .groups > section { break-inside: avoid; }
      .here dl > div { border-top: 0; }
    }
  `],
})
export class ShortcutOverviewComponent {
  private readonly active = inject<ShortcutsHere | null>(MAT_DIALOG_DATA);
  private readonly translate = inject(TranslateService);
  private readonly confirm = inject(ConfirmService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  readonly known = !!this.active;
  /** Gerade geht nichts, später schon („Nach dem Lösen:“). */
  readonly later = this.active?.later ?? null;
  private readonly rows = computed(() => SHORTCUTS.map(s => ({ id: s.id, group: s.group, keys: keysOf(s.id).map(keyCaps), changed: !!chosenKeys()[s.id] })));
  readonly here = computed(() => this.rows().filter(r => this.active?.now.has(r.id)));
  readonly soon = computed(() => this.rows().filter(r => this.later?.keys.includes(r.id)));
  readonly groups = computed(() => SHORTCUT_GROUPS.map(id => ({ id, rows: this.rows().filter(r => r.group === id) })));
  readonly anyChanged = computed(() => this.rows().some(r => r.changed));

  /** Die Aktion, die gerade auf ihre neue Taste wartet. */
  readonly waiting = signal<ShortcutId | null>(null);
  readonly question = signal<{ id: ShortcutId; kind: KeyChange['kind'] | 'unusable'; next: ChosenKeys | null; params: Record<string, string> } | null>(null);

  constructor() {
    // Vor allen anderen: die gewählte Taste darf weder das Fenster schließen noch einen Knopf drücken.
    const onKey = (e: KeyboardEvent) => this.capture(e);
    window.addEventListener('keydown', onKey, true);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('keydown', onKey, true));
  }

  text(id: ShortcutId): string { return shortcutText(id, this.translate, true); }
  defaultText(id: ShortcutId): string { return keyText(defaultKey(id), this.translate); }

  wait(id: ShortcutId): void { this.question.set(null); this.waiting.set(id); }

  private capture(e: KeyboardEvent): void {
    const id = this.waiting();
    if (!id) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.key === 'Escape') { this.done(id); return; }
    const pressed = pressedKey(e);
    if (!pressed) return;
    if (pressed === 'unusable') { this.question.set({ id, kind: 'unusable', next: null, params: {} }); this.done(id); return; }
    this.propose(id, pressed.key);
  }

  reset(id: ShortcutId): void { this.propose(id, defaultKey(id)); }

  private propose(id: ShortcutId, key: string): void {
    const change = changeKey(id, key);
    this.question.set(null);
    if (change.kind === 'free') saveChosenKeys(change.next);
    else {
      this.question.set({ id, kind: change.kind, next: change.kind === 'blocked' ? null : change.next, params: {
        key: keyText(key, this.translate), action: this.translate.instant('shortcuts.action.' + change.other),
        gets: change.kind === 'blocked' ? '' : keyText(change.gets, this.translate),
      } });
    }
    this.done(id);
  }

  answer(yes: boolean): void {
    const q = this.question();
    if (!q) return;
    this.question.set(null);
    if (yes && q.next) saveChosenKeys(q.next);
    this.done(q.id);
  }

  resetAll(): void {
    this.confirm.ask('shortcuts.resetAllAsk', undefined, { confirm: this.translate.instant('shortcuts.resetAll') })
      .subscribe(yes => { if (yes) { this.question.set(null); saveChosenKeys({}); } });
  }

  /** Die Zeile steht wieder da: Fokus auf die Rückfrage, sonst zurück auf ihre Taste. */
  private done(id: ShortcutId): void {
    this.waiting.set(null);
    afterNextRender(() => (this.host.querySelector<HTMLElement>('.ask .yes') ?? this.host.querySelector<HTMLElement>(`.keys[data-id="${id}"]`))?.focus(), { injector: this.injector });
  }
}
