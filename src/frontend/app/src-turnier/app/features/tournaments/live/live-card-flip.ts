import { CardPositions, flipDeltas } from './live-boards.util';

/**
 * FLIP-Animation des Bretter-Rasters (1.043.0): Karten, die durch ein neues Ergebnis ans Ende umgezogen sind, gleiten von
 * der alten Lage an die neue. Hält Lage und Fertig-Stand der Karten im letzten Bild; Erstladen/Rundenwechsel haben keine
 * Vorgänger → kein Sprung.
 */
export class LiveCardFlip {
  private pos: CardPositions = new Map();
  private done: ReadonlyMap<string, boolean> = new Map();

  /** Nach einem Bild mit geänderten Brettern rufen; `motion` = Bewegung erlaubt (kein E-Ink, kein „Bewegung reduzieren“). */
  update(grid: HTMLElement | undefined, boards: readonly { key: string; game: { finished: boolean } }[], motion: boolean): void {
    const cards = grid ? Array.from(grid.querySelectorAll<HTMLElement>(':scope > [data-key]')) : [];
    const pos = new Map(cards.map(c => [c.dataset['key'] ?? '', { x: c.offsetLeft, y: c.offsetTop }]));
    const done = new Map(boards.map(b => [b.key, b.game.finished]));
    if (motion) {
      const deltas = flipDeltas(this.pos, pos, this.done, done);
      for (const c of cards) {
        const d = deltas.get(c.dataset['key'] ?? '');
        // Karte im Vollbild nicht anfassen: ein transform am Host machte ihn zum Bezugsrahmen des position:fixed.
        if (!d || typeof c.animate !== 'function' || c.querySelector('.lb-fs')) continue;
        c.animate([{ transform: `translate(${d.dx}px, ${d.dy}px)` }, { transform: 'none' }],
          { duration: 450, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' });
      }
    }
    this.pos = pos;
    this.done = done;
  }
}
