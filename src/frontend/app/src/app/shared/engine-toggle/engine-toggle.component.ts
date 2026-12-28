import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../icon-label/icon-label.directive';

/** DER Schalter „Engine“ an einem Brett (DESIGN 5.12): überall dasselbe Symbol, derselbe Name, gefüllt = an. */
@Component({
  selector: 'app-engine-toggle',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective],
  template: `
    <button mat-icon-button type="button" class="engine-toggle" [class.on]="on()" [attr.aria-pressed]="on()" (click)="toggled.emit()"
            [appIconLabel]="('repertoire.mergedTree.engine' | translate) + (key() ? ' (' + key() + ')' : '')" [attr.aria-keyshortcuts]="key() || null"><mat-icon>memory</mat-icon></button>
  `,
  styles: [`
    :host { flex: none; }
    .on { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
  `],
})
export class EngineToggleComponent {
  readonly on = input.required<boolean>();
  /** Taste, mit der die Seite sie schaltet; steht im Hinweis. */
  readonly key = input('');
  readonly toggled = output<void>();
}
