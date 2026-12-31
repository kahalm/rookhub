import { ChangeDetectionStrategy, Component, Input, Output, EventEmitter } from '@angular/core';
import { MoveNavComponent } from '../../shared/move-nav/move-nav.component';

/**
 * Zugleiste für die Lösungs-Durchsicht (Standard-, Buch- und Endless-Puzzle): die gemeinsame `app-move-nav`
 * mit Zähler. Reine Darstellung: die Eltern-Komponente hält Index/Gesamtzahl und führt bei den Events ihre
 * eigene Logik aus (Timer stoppen, Brett aufbauen, …). Die Disabled-Logik (erster/letzter Schritt)
 * ist identisch über alle Modi und daher hier gekapselt.
 */
@Component({
  selector: 'app-review-nav',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveNavComponent],
  template: `
    <div class="review-nav">
      <app-move-nav [atStart]="currentIndex <= 0" [atEnd]="currentIndex >= totalSteps"
                    (first)="first.emit()" (previous)="prev.emit()" (next)="next.emit()" (last)="last.emit()">
        <span class="review-counter">{{ currentIndex }} / {{ totalSteps }}</span>
      </app-move-nav>
    </div>
  `,
  styles: [`
    .review-nav { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 4px; }
    .review-counter { font-variant-numeric: tabular-nums; min-width: 56px; text-align: center; }
  `],
})
export class ReviewNavComponent {
  @Input() currentIndex = 0;
  @Input() totalSteps = 0;
  @Output() first = new EventEmitter<void>();
  @Output() prev = new EventEmitter<void>();
  @Output() next = new EventEmitter<void>();
  @Output() last = new EventEmitter<void>();
}
