import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { AuthService } from '../../../core/auth.service';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { RoomLaunch } from './room-launch';
import { RoomLauncherService } from './room-launcher.service';

/**
 * Einstieg „Gemeinsam analysieren“ für jedes Brett (1.103.0): `launch` liefert BEIM KLICK, was gerade zu sehen ist (Partie +
 * Stelle, Stellung, Namensvorschlag) — so stimmt die Stelle auch nach dem Blättern. Nur angemeldet (Gäste treten per Link
 * bei). Arten: Rahmenknopf (`stroked`), Textknopf (`text`) oder Symbolknopf (`icon`, Name im Tooltip/aria-label). In einem
 * ⋮-Menü ruft der Gastgeber {@link RoomLauncherService.open} aus seinem eigenen `mat-menu-item` (sonst kennt das Menü den
 * Eintrag für die Tastaturführung nicht).
 */
@Component({
  selector: 'app-open-room-button',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective],
  template: `
    @if (auth.isLoggedIn) {
      @switch (kind()) {
        @case ('icon') {
          <button mat-icon-button type="button" class="open-room-btn" (click)="open()" [disabled]="disabled()"
                  [appIconLabel]="'analysisRoom.start' | translate"><mat-icon>groups</mat-icon></button>
        }
        @case ('text') {
          <button mat-button type="button" class="open-room-btn" (click)="open()" [disabled]="disabled()">
            <mat-icon>groups</mat-icon> {{ 'analysisRoom.start' | translate }}
          </button>
        }
        @default {
          <button mat-stroked-button type="button" class="open-room-btn" (click)="open()" [disabled]="disabled()">
            <mat-icon>groups</mat-icon> {{ 'analysisRoom.start' | translate }}
          </button>
        }
      }
    }
  `,
  styles: [`:host { display: contents; }`],
})
export class OpenRoomButtonComponent {
  readonly auth = inject(AuthService);
  private readonly launcher = inject(RoomLauncherService);
  /** Was gerade zu sehen ist — wird erst beim Klick gelesen; `null` = gerade nichts (Knopf tut nichts). */
  readonly launch = input.required<() => RoomLaunch | null>();
  readonly kind = input<'stroked' | 'text' | 'icon'>('stroked');
  readonly disabled = input(false);

  open(): void {
    const l = this.launch()();
    if (l) this.launcher.open(l);
  }
}
