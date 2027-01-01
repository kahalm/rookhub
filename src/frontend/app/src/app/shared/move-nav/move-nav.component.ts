import { ChangeDetectionStrategy, Component, booleanAttribute, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { ShortcutKeyPipe } from '../shortcuts/shortcut-key.pipe';
import { IconLabelDirective } from '../icon-label/icon-label.directive';
import { ConfirmJumpDirective } from './confirm-jump.directive';

/**
 * DIE Zugleiste unter einem Brett: Anfang, zurück, vor, Ende (DESIGN 5.12). Überall dieselben Symbole, Namen und Tippflächen.
 *
 * Die Knöpfe liegen ohne eigene Hülle in der Zeile der Seite; was nur diese Seite braucht, steht dort dahinter. Inhalt des Tags
 * kommt zwischen „zurück“ und „vor“ (etwa „3 von 12“).
 *
 *     <div class="nav">
 *       <app-move-nav [atStart]="ply === 0" [atEnd]="ply === last" (first)="…" (previous)="…" (next)="…" (last)="…" />
 *       <button mat-icon-button …>
 *     </div>
 *
 * „Anfang“ und „Ende“ fragen beim Klick nach (`appConfirmJump`); `first`/`last` kommen erst nach dem Ja.
 * Wer eine eigene Leiste baut, begründet das in `move-nav-everywhere.spec.ts`.
 */
@Component({
  selector: 'app-move-nav',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, ShortcutKeyPipe, IconLabelDirective, ConfirmJumpDirective],
  template: `
    <button mat-icon-button type="button" class="nav-start" [disabledInteractive]="keepFocus()" [disabled]="atStart()" appConfirmJump="start" (jump)="first.emit()" [appIconLabel]="('pgnViewer.nav.first' | translate) + (keys() ? ' (' + ('first' | shortcutKey) + ')' : '')">
      <mat-icon>first_page</mat-icon>
    </button>
    <button mat-icon-button type="button" class="nav-prev" [disabledInteractive]="keepFocus()" [disabled]="atStart()" (click)="previous.emit()" [appIconLabel]="('pgnViewer.nav.previous' | translate) + (keys() ? ' (' + ('previous' | shortcutKey) + ')' : '')">
      <mat-icon>chevron_left</mat-icon>
    </button>
    <ng-content />
    <button mat-icon-button type="button" class="nav-next" [disabledInteractive]="keepFocus()" [disabled]="atEnd()" (click)="next.emit()" [appIconLabel]="('pgnViewer.nav.next' | translate) + (keys() ? ' (' + ('next' | shortcutKey) + ')' : '')">
      <mat-icon>chevron_right</mat-icon>
    </button>
    <button mat-icon-button type="button" class="nav-end" [disabledInteractive]="keepFocus()" [disabled]="atEnd()" appConfirmJump="end" (jump)="last.emit()" [appIconLabel]="('pgnViewer.nav.last' | translate) + (keys() ? ' (' + ('last' | shortcutKey) + ')' : '')">
      <mat-icon>last_page</mat-icon>
    </button>
  `,
  styles: [`
    :host { display: contents; }
    button { flex: none; --mat-icon-button-state-layer-size: 44px; }
    /* --nav-finger: Leisten mit weiteren Schaltern machen die Knöpfe auf sehr schmalen Fenstern kleiner. */
    @media (pointer: coarse) { button { --mat-icon-button-state-layer-size: var(--nav-finger, 48px); } }
    /* Klasse "big": ◀ ▶ groß in der Mitte, die Sprünge blass daneben, wie in der Brettansicht. */
    @media (min-width: 900px) {
      :host(.big) :is(.nav-prev, .nav-next) { display: inline-flex; align-items: center; justify-content: center; width: 64px; height: 44px; padding: 0; border-radius: 10px;
        background: color-mix(in srgb, currentColor 8%, transparent); }
      :host(.big) :is(.nav-start, .nav-end) { opacity: 0.7; }
    }
  `],
})
export class MoveNavComponent {
  /** Es gibt keinen früheren Zug: „Anfang“ und „zurück“ sind gesperrt. */
  readonly atStart = input(false);
  /** Es gibt keinen späteren Zug: „vor“ und „Ende“ sind gesperrt. */
  readonly atEnd = input(false);
  /** Gesperrte Knöpfe behalten den Fokus: im Dialog fiele er sonst am Anfang und Ende heraus. */
  readonly keepFocus = input(false);
  /** Die Seite blättert auch mit den Tasten der Liste (`shared/shortcuts`): dann stehen die Tasten im Hinweis. */
  readonly keys = input(false, { transform: booleanAttribute });
  readonly first = output<void>();
  readonly previous = output<void>();
  readonly next = output<void>();
  readonly last = output<void>();
}
