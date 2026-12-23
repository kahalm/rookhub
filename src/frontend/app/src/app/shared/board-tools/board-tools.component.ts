import { ChangeDetectionStrategy, Component, Injector, inject, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { copyText } from '../clipboard.util';

/**
 * „FEN kopieren“ und „Brett drehen“ in der schmalen Knopfzeile über dem Brett, links neben „Brett & Figuren“ — gleiche
 * Größe und Blässe wie die Nachbarn (DESIGN 5.12). Eingebaut über `app-board-fullscreen-button [fen]/[flippable]`.
 *
 * <p>Drehen meldet nur (`flip`), die Ansicht dreht die Brett-Komponente. Kopiert wird die Stellung, die das Brett zeigt.</p>
 */
@Component({
  selector: 'app-board-tools',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe],
  template: `
    @if (fen()) {
      <button type="button" class="board-tool-btn" data-testid="board-copy-fen" (click)="copy($event)"
              [attr.title]="'ebooks.reader.copyFen' | translate" [attr.aria-label]="'ebooks.reader.copyFen' | translate">
        <mat-icon>content_copy</mat-icon>
      </button>
    }
    @if (flippable()) {
      <button type="button" class="board-tool-btn" data-testid="board-flip" (click)="turn($event)"
              [attr.title]="'ebooks.reader.flip' | translate" [attr.aria-label]="'ebooks.reader.flip' | translate">
        <mat-icon>cached</mat-icon>
      </button>
    }
  `,
  styles: [`
    :host { display: inline-flex; gap: 4px; line-height: 0; }
    .board-tool-btn {
      width: 22px; height: 22px;
      display: grid; place-items: center;
      padding: 0;
      margin-bottom: 2px;
      border: 0;
      border-radius: 4px;
      cursor: pointer;
      background: transparent;
      color: currentColor;
      opacity: 0.45;
      transition: opacity 0.12s ease-in-out, background 0.12s ease-in-out;
    }
    .board-tool-btn mat-icon { font-size: 18px; width: 18px; height: 18px; line-height: 18px; }
    .board-tool-btn:hover, .board-tool-btn:focus-visible {
      opacity: 1;
      background: color-mix(in srgb, currentColor 12%, transparent);
    }
    /* Grober Zeiger: Trefferfläche wie bei den Nachbarn nach links und oben auf 44 × 35 px (UX-007). */
    @media (pointer: coarse) {
      :host { gap: 24px; }
      .board-tool-btn { position: relative; opacity: 0.7; }
      .board-tool-btn::after { content: ''; position: absolute; top: -11px; bottom: -2px; left: -22px; right: 0; }
    }
  `],
})
export class BoardToolsComponent {
  /** Angezeigte Stellung; leer = kein Kopier-Knopf. */
  readonly fen = input<string | null>(null);
  readonly flippable = input(false);
  readonly flip = output<void>();

  private readonly injector = inject(Injector);

  /** Klick nicht ans Brett durchreichen — sonst zieht chessground darunter eine Figur an. */
  turn(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.flip.emit();
  }

  copy(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    const fen = this.fen();
    if (!fen) return;
    copyFen(fen, this.injector.get(SnackbarService), this.injector.get(TranslateService));
  }
}

/** FEN in die Zwischenablage; ohne Zwischenablage steht sie zum Abschreiben da. */
export function copyFen(fen: string, snackbar: SnackbarService, translate: TranslateService): void {
  void copyText(fen).then(ok => ok
    ? snackbar.copy(translate.instant('ebooks.reader.fenCopied'))
    : snackbar.warn(fen, { duration: 0 }));
}
