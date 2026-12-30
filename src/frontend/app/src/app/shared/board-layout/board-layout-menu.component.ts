import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../icon-label/icon-label.directive';
import { BoardLayoutService } from './board-layout.service';

/** Knopf „Aufteilung“ neben den Schaltern für Kommentar und Engine. */
@Component({
  selector: 'app-board-layout-menu',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatMenuModule, TranslatePipe, IconLabelDirective],
  template: `
    @if (layouts.available().length > 1) {
      <button mat-icon-button type="button" class="layout-menu" [matMenuTriggerFor]="menu" [appIconLabel]="'reading.layout.title' | translate"><mat-icon>view_quilt</mat-icon></button>
      <mat-menu #menu="matMenu">
        @for (l of layouts.available(); track l.id) {
          <button mat-menu-item type="button" role="menuitemradio" [attr.aria-checked]="layouts.layout() === l.id" (click)="layouts.choose(l.id)">
            <mat-icon>{{ layouts.layout() === l.id ? 'radio_button_checked' : 'radio_button_unchecked' }}</mat-icon>
            <span>{{ l.label | translate }}</span>
          </button>
        }
      </mat-menu>
    }
  `,
  styles: [':host { flex: none; }'],
})
export class BoardLayoutMenuComponent {
  readonly layouts = inject(BoardLayoutService);
}
