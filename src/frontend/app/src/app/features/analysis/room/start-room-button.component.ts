import { ChangeDetectionStrategy, Component, Injector, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { AnalysisNode } from '../analysis-tree';
import { RoomLauncherService } from './room-launcher.service';

/**
 * Kopfknopf „Gemeinsam analysieren“ des Analysebretts: öffnet den Dialog „Name des Raums“ (Vorschlag = Überschrift des
 * Bretts, sonst „Analyse <Datum>“) und legt den Raum mit Ausgangsstellung, ganzem Baum und der aktuellen Stelle an
 * (1.103.0 über {@link RoomLauncherService}, wie alle anderen Bretter). Hier auch für Gäste — wie seit 1.079.0.
 */
@Component({
  selector: 'app-start-room-button',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    <button mat-stroked-button type="button" class="room-btn" (click)="start()" [disabled]="disabled()">
      <mat-icon>groups</mat-icon> {{ 'analysisRoom.start' | translate }}
    </button>
  `,
})
export class StartRoomButtonComponent {
  private readonly injector = inject(Injector);
  readonly root = input.required<AnalysisNode>();
  readonly current = input.required<AnalysisNode>();
  readonly disabled = input(false);
  /** Namensvorschlag (Überschrift des Analysebretts: „Weiß – Schwarz“, Kapitel …). */
  readonly title = input<string | null>(null);

  start(): void {
    this.injector.get(RoomLauncherService).open({ title: this.title(), root: this.root(), current: this.current() });
  }
}
