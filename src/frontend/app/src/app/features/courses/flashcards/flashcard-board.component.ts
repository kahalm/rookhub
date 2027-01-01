import { ChangeDetectionStrategy, Component, Input, OnChanges, input } from '@angular/core';
import { DrawShape } from 'chessground/draw';
import { BOARD_THEMES } from '../../puzzles/board-theme.util';

/**
 * Druck-Schwarzweiß-Varianten (Aufgabenblatt). `bw`: weiße helle Felder, dunkle Felder als feine
 * Schraffur wie im klassischen Diagrammbuch — kein Grauraster, das der Laserdrucker zu Brei
 * dithert. `bwgray`: dunkle Felder in sehr hellem Grau. Beide mit klarem Brettrand.
 */
export const MONO_BOARD_THEMES = ['bw', 'bwgray'] as const;

/** Abstand der Schraffurlinien entlang einer Achse (Feldbreite = 1); senkrecht gemessen ≈ 0,12. */
const HATCH_STEP = 0.17;

/**
 * 45°-Schraffur (von links unten nach rechts oben) für alle dunklen Felder als EIN Pfad. Die Linien liegen auf
 * einem brettweiten Raster (x + y = k·Schritt), laufen also über die Feldecken hinweg in einer Flucht.
 */
export function hatchPathFor(squares: { x: number; y: number; light: boolean }[], step = HATCH_STEP): string {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const parts: string[] = [];
  for (const sq of squares) {
    if (sq.light) continue;
    // Linie: px + py = u (SVG-y zeigt nach unten → Strich von links unten nach rechts oben, wie im Diagrammbuch)
    const uMin = sq.x + sq.y, uMax = sq.x + sq.y + 2;
    for (let k = Math.ceil(uMin / step + 1e-9); k * step < uMax - 1e-9; k++) {
      const u = k * step;
      const x1 = Math.max(sq.x, u - (sq.y + 1)), x2 = Math.min(sq.x + 1, u - sq.y);
      if (x2 - x1 < 1e-6) continue;
      parts.push(`M${r(x1)} ${r(u - x1)}L${r(x2)} ${r(u - x2)}`);
    }
  }
  return parts.join('');
}

/**
 * DRUCKFESTES Schachbrett als Inline-SVG: Felder als Rechtecke, Figuren als `<image>`-Verweise auf
 * die mitgelieferten Piece-SVGs (`/piece/<set>/wK.svg` …), Pfeile/Feld-Markierungen als
 * SVG-Formen. Bewusst KEIN chessground: dessen Figuren sind CSS-Hintergrundbilder, und Browser
 * drucken Hintergründe standardmäßig NICHT — die Karten wären leer. `<image>`-Inhalte druckt
 * jeder Browser.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-flashcard-board',
  standalone: true,
  template: `
    <svg [attr.viewBox]="viewBox" [class.fb-coords]="coordinates" xmlns="http://www.w3.org/2000/svg">
      @for (sq of squares; track sq.x + '-' + sq.y) {
        <!-- Klassen fb-l/fb-d: der E-Ink-Modus färbt die Felder weiß/grau um (_eink.scss, d3-rk-eink-flashcards-brett-
             farbig); das fill-Attribut bleibt die Druck-/Normalfarbe (CSS schlägt Präsentationsattribute). -->
        <rect [attr.x]="sq.x" [attr.y]="sq.y" width="1" height="1" [class.fb-l]="sq.light" [class.fb-d]="!sq.light"
              [attr.fill]="sq.light ? lightFill : darkFill" />
      }
      @if (boardTheme() === 'bw') {
        <!-- Schraffur der dunklen Felder als ECHTE Linien, kein <pattern>: Chromes PDF-Ausgabe (Drucken → PDF) macht aus
             einem SVG-Muster eine flache Graufläche — genau das Grauraster, das der Laserdrucker matschig dithert. -->
        <path class="fb-hatch" [attr.d]="hatchPath" fill="none" stroke="#000" stroke-width="0.024" stroke-linecap="butt" />
      }
      @if (mono) {
        <rect class="fb-frame" x="0" y="0" width="8" height="8" fill="none" stroke="#000" stroke-width="0.045" />
      } @else if (coordinates) {
        <!-- Unsichtbare Brettkante: der E-Ink-Modus zeichnet den Rahmen hier statt um die Koordinaten (_eink.scss). -->
        <rect class="fb-edge" x="0" y="0" width="8" height="8" fill="none" />
      }
      @for (p of pieces; track p.x + '-' + p.y) {
        <image [attr.href]="p.href" [attr.x]="p.x" [attr.y]="p.y" width="1" height="1" />
      }
      @for (c of circles; track c.x + '-' + c.y) {
        <circle [attr.cx]="c.x" [attr.cy]="c.y" r="0.46" fill="none"
                [attr.stroke]="c.color" stroke-width="0.08" opacity="0.85" />
      }
      @for (a of arrows; track a.x1 + '-' + a.y1 + '-' + a.x2 + '-' + a.y2) {
        <line [attr.x1]="a.x1" [attr.y1]="a.y1" [attr.x2]="a.x2" [attr.y2]="a.y2"
              [attr.stroke]="a.color" stroke-width="0.16" opacity="0.85" stroke-linecap="round" />
        <polygon [attr.points]="a.head" [attr.fill]="a.color" opacity="0.85" />
      }
      <!-- Bezeichner liegen NEBEN dem Brett auf der Karte, nicht auf Feldern: Textfarbe der Umgebung (a1-rk-flashcard-
           koordinaten-dunkel) — im dunklen Design hell, auf dem weißen Druckblatt schwarz. -->
      @if (coordinates) {
        @for (f of fileLabels; track f.text) {
          <text class="fb-coord" [attr.x]="f.x" y="8.32" font-size="0.32" text-anchor="middle"
                fill="currentColor" [attr.opacity]="mono ? 1 : 0.7">{{ f.text }}</text>
        }
        @for (r of rankLabels; track r.text) {
          <text class="fb-coord" x="-0.22" [attr.y]="r.y" font-size="0.32" text-anchor="middle"
                dominant-baseline="central" fill="currentColor" [attr.opacity]="mono ? 1 : 0.7">{{ r.text }}</text>
        }
      }
    </svg>
  `,
  styles: [`
    :host { display: block; }
    svg { display: block; width: 100%; height: auto; }
  `],
})
export class FlashcardBoardComponent implements OnChanges {
  @Input() fen = '';
  @Input() orientation: 'white' | 'black' = 'white';
  @Input() shapes: DrawShape[] = [];
  @Input() pieceSet = 'cburnett';
  /** Linien- und Reihenbezeichner am Brettrand (Aufgabenblatt: auf Papier gibt es kein Hovern). */
  @Input() coordinates = false;
  /** Brettfarben: ein flaches Thema aus `BOARD_THEMES` (Standard `brown`) oder `bw`/`bwgray` für den Druck. */
  readonly boardTheme = input('brown');

  /** Schraffur-Pfad der dunklen Felder (nur Thema `bw`). */
  hatchPath = '';

  get mono(): boolean { return (MONO_BOARD_THEMES as readonly string[]).includes(this.boardTheme()); }

  get lightFill(): string {
    if (this.mono) return '#fff';
    return (BOARD_THEMES.find(t => t.key === this.boardTheme() && !t.img) ?? BOARD_THEMES[0]).light;
  }

  get darkFill(): string {
    if (this.boardTheme() === 'bw') return '#fff';   // Schraffur liegt als Pfad darüber
    if (this.boardTheme() === 'bwgray') return '#d4d4d4';
    return (BOARD_THEMES.find(t => t.key === this.boardTheme() && !t.img) ?? BOARD_THEMES[0]).dark;
  }

  /** Mit Bezeichnern braucht die Zeichenfläche links und unten Luft — sonst schneidet sie ab. */
  get viewBox(): string { return this.coordinates ? '-0.45 0 8.45 8.5' : '0 0 8 8'; }

  fileLabels: { x: number; text: string }[] = [];
  rankLabels: { y: number; text: string }[] = [];

  squares: { x: number; y: number; light: boolean }[] = [];
  pieces: { x: number; y: number; href: string }[] = [];
  arrows: { x1: number; y1: number; x2: number; y2: number; head: string; color: string }[] = [];
  circles: { x: number; y: number; color: string }[] = [];

  // chessground-Standard-Pinsel (dieselben Farben wie im Solver-Review).
  private static readonly BRUSHES: Record<string, string> = {
    green: '#15781b', red: '#882020', blue: '#003088', yellow: '#e68f00',
  };

  ngOnChanges(): void {
    this.squares = [];
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++)
        this.squares.push({ x, y, light: (x + y) % 2 === 0 });
    this.hatchPath = this.boardTheme() === 'bw' ? hatchPathFor(this.squares) : '';

    this.pieces = [];
    const rows = (this.fen.split(' ')[0] || '').split('/');
    for (let r = 0; r < Math.min(rows.length, 8); r++) {
      let file = 0;
      for (const c of rows[r]) {
        if (c >= '1' && c <= '8') { file += Number(c); continue; }
        if (file >= 8) break;
        const code = (c === c.toUpperCase() ? 'w' : 'b') + c.toUpperCase();
        const { x, y } = this.toXY(file, 7 - r);
        this.pieces.push({ x, y, href: `/piece/${this.pieceSet}/${code}.svg` });
        file++;
      }
    }

    // Bezeichner folgen der Ausrichtung: von Schwarz aus steht a rechts und 1 oben.
    this.fileLabels = [];
    this.rankLabels = [];
    for (let i = 0; i < 8; i++) {
      this.fileLabels.push({ x: i + 0.5, text: String.fromCharCode(97 + (this.orientation === 'white' ? i : 7 - i)) });
      this.rankLabels.push({ y: i + 0.5, text: String(this.orientation === 'white' ? 8 - i : i + 1) });
    }

    this.arrows = [];
    this.circles = [];
    for (const s of this.shapes || []) {
      const color = FlashcardBoardComponent.BRUSHES[s.brush || 'green'] || FlashcardBoardComponent.BRUSHES['green'];
      const o = this.keyToXY(s.orig as string);
      if (!o) continue;
      if (!s.dest) {
        this.circles.push({ x: o.x + 0.5, y: o.y + 0.5, color });
        continue;
      }
      const d = this.keyToXY(s.dest as string);
      if (!d) continue;
      // Pfeil von Feldmitte zu Feldmitte, vor der Spitze verkürzt; Spitze als Dreieck.
      const cx1 = o.x + 0.5, cy1 = o.y + 0.5, cx2 = d.x + 0.5, cy2 = d.y + 0.5;
      const dx = cx2 - cx1, dy = cy2 - cy1;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const tipX = cx2 - ux * 0.18, tipY = cy2 - uy * 0.18;
      const baseX = tipX - ux * 0.34, baseY = tipY - uy * 0.34;
      const px = -uy, py = ux;
      const head = `${tipX},${tipY} ${baseX + px * 0.2},${baseY + py * 0.2} ${baseX - px * 0.2},${baseY - py * 0.2}`;
      this.arrows.push({ x1: cx1 + ux * 0.28, y1: cy1 + uy * 0.28, x2: baseX, y2: baseY, head, color });
    }
  }

  /** Brett-Koordinaten (file 0..7 = a..h, rank 0..7 = 1..8) → SVG-Zelle, Ausrichtung beachtet. */
  private toXY(file: number, rank: number): { x: number; y: number } {
    return this.orientation === 'white'
      ? { x: file, y: 7 - rank }
      : { x: 7 - file, y: rank };
  }

  private keyToXY(key: string): { x: number; y: number } | null {
    if (!key || key.length < 2) return null;
    const file = key.charCodeAt(0) - 97;
    const rank = Number(key[1]) - 1;
    if (file < 0 || file > 7 || !(rank >= 0 && rank <= 7)) return null;
    return this.toXY(file, rank);
  }
}
