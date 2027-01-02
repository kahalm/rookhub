import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { PresentCodeFormComponent } from '../../shared/present/present-code-form.component';
import { PresentService } from '../../shared/present/present.service';

/** Ziel des QR-Codes auf dem Beamer. Verbunden wird erst auf Knopfdruck: ein untergeschobener Link soll nichts mitlesen lassen. */
@Component({
  selector: 'app-present-connect',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatCardModule, RouterLink, TranslatePipe, PresentCodeFormComponent],
  template: `
    <mat-card class="page">
      <h1>{{ 'present.connectTitle' | translate }}</h1>
      @if (present.link()) {
        <p>{{ 'present.next' | translate }}</p>
        <nav>
          <a mat-stroked-button routerLink="/games">{{ 'nav.games' | translate }}</a>
          <a mat-stroked-button routerLink="/analysis">{{ 'nav.analysis' | translate }}</a>
          <a mat-stroked-button routerLink="/courses">{{ 'nav.courses' | translate }}</a>
          <a mat-stroked-button routerLink="/puzzles">{{ 'nav.puzzles' | translate }}</a>
        </nav>
      } @else {
        <app-present-code-form [code]="code" />
      }
    </mat-card>
  `,
  styles: [`
    .page { max-width: 480px; margin: 24px auto; padding: 24px; }
    h1 { margin: 0 0 16px; font-size: 1.5rem; }
    nav { display: flex; flex-wrap: wrap; gap: 8px; }
  `],
})
export class PresentConnectComponent {
  protected readonly present = inject(PresentService);
  protected readonly code = /^#code=(\d{6})$/.exec(location.hash)?.[1] ?? '';
}
