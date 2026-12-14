import { PinPattern } from './pin-palette';

/**
 * Karten-Pins im E-Ink-Modus (DESIGN 3.6/8.2): Muster statt Farbe, reines Schwarz-Weiss. EINE Zeichenfunktion fuer Karte und
 * Legende — so kann die Legende nie ein anderes Muster erklaeren, als auf der Karte steht.
 */

/** Abstand Spitze → Kopfmitte, in Kopfradien (dieselbe Form wie der farbige Pin, siehe `map-pin-marker`). */
export const HEAD_DISTANCE = 1.55;

/**
 * Wo die Tangente von der Spitze den Kopfkreis beruehrt, als Winkel. Ergibt sich aus `HEAD_DISTANCE`: `acos(r / d)` — genau
 * dort geht der runde Kopf in die Flanke des Schwanzes ueber, ohne Knick.
 */
const TangentAngle = Math.acos(1 / HEAD_DISTANCE);

/** Randbreiten: der helle Hof trennt uebereinanderliegende Pins; „gemerkt" setzt um ihn einen zweiten schwarzen Ring. */
export const EINK_WEIGHT = 6;
export const EINK_WEIGHT_MARKED = 10;

export interface EinkPin {
  pattern: PinPattern;
  /** Gemerkt: Doppelring statt dunklem Rand — auf einer schwarzen Fuellung waere ein Rand unsichtbar. */
  marked?: boolean;
  /** Nur ungefaehr verortet: ein Oval um die Spitze statt blasser Fuellung. */
  vague?: boolean;
  /** Anzahl im Kopf, auf weissem Feld. */
  label?: string;
  font?: string;
}

/** Der Umriss: Kopf von der rechten Beruehrung herum zur linken, dann auf die Spitze und zu. */
export function pinPath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y - r * HEAD_DISTANCE, r, TangentAngle, Math.PI - TangentAngle, true);
  ctx.lineTo(x, y);
  ctx.closePath();
}

/** Zeichnet einen Pin mit der Spitze auf (x, y) und dem Kopfradius r. */
export function drawEinkPin(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, pin: EinkPin): void {
  const headY = y - r * HEAD_DISTANCE;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);

  if (pin.vague) {
    for (const [colour, width] of [['#fff', 5], ['#000', 2]] as const) {
      ctx.beginPath();
      ctx.ellipse(x, y, r * 0.95, r * 0.4, 0, 0, 2 * Math.PI);
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.stroke();
    }
  }

  pinPath(ctx, x, y, r);
  if (pin.marked) {
    ctx.strokeStyle = '#000';
    ctx.lineWidth = EINK_WEIGHT_MARKED;
    ctx.stroke();
  }
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = EINK_WEIGHT;
  ctx.stroke();
  ctx.fillStyle = pin.pattern === 'solid' ? '#000' : pin.pattern === 'unknown' ? '#ccc' : '#fff';
  ctx.fill();

  if (pin.pattern === 'hatch' || pin.pattern === 'dots') {
    ctx.save();
    ctx.clip();
    if (pin.pattern === 'hatch') hatch(ctx, x, headY, r, y); else dots(ctx, x, headY, r, y);
    ctx.restore();
    pinPath(ctx, x, y, r);
  }
  ctx.strokeStyle = '#000';
  ctx.lineWidth = pin.pattern === 'open' ? 3 : 2;
  if (pin.pattern === 'unknown') ctx.setLineDash([3, 2.5]);
  ctx.stroke();

  if (pin.label) {
    ctx.setLineDash([]);
    ctx.font = pin.font ?? `bold ${Math.round(r)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const height = Number(/(\d+)px/.exec(ctx.font)?.[1] ?? r) + 2;
    const width = Math.max(height, ctx.measureText(pin.label).width + 4);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.ellipse(x, headY, width / 2 + 1, height / 2 + 1, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.fillText(pin.label, x, headY);
  }
  ctx.restore();
}

/** Schraege Streifen, 2,5 px breit im Abstand von 5,5 px — feiner verschwimmt am E-Ink-Schirm zu Grau. */
function hatch(ctx: CanvasRenderingContext2D, x: number, headY: number, r: number, tipY: number): void {
  const height = tipY - (headY - r);
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let d = -r - height; d <= r; d += 7.8) {
    ctx.moveTo(x + d, tipY);
    ctx.lineTo(x + d + height, tipY - height);
  }
  ctx.stroke();
}

/** Versetzte Punkte. */
function dots(ctx: CanvasRenderingContext2D, x: number, headY: number, r: number, tipY: number): void {
  const step = 4.5;
  ctx.fillStyle = '#000';
  for (let row = 0, py = headY - r + 2.5; py < tipY; row++, py += step) {
    for (let px = x - r - (row % 2 ? step / 2 : 0); px <= x + r + step; px += step) {
      ctx.beginPath();
      ctx.arc(px, py, 1.3, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
}

/** Derselbe Pin als Bild fuer die Legende (`data:`-Adresse, doppelte Aufloesung); leer ohne Canvas. */
export function einkPinImage(pin: EinkPin, radius = 8): string {
  const canvas = document.createElement('canvas');
  canvas.width = LEGEND_PIN.width * 2;
  canvas.height = LEGEND_PIN.height * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.scale(2, 2);
  drawEinkPin(ctx, LEGEND_PIN.width / 2, LEGEND_PIN.height - 5, radius, pin);
  return canvas.toDataURL();
}

/** Masse des Legendenbilds in CSS-Pixeln. */
export const LEGEND_PIN = { width: 28, height: 31 };
