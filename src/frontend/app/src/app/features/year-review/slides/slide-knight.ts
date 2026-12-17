import { C, hexagon, n1, polygon } from './slide-draw';

/**
 * Der Neon-Springer des Titelblatts (1.164.0): schwarze Figur mit violetter Leuchtkante vor Ring und Fadenkreuz, nachgezeichnet nach der
 * Vorlage des Betreibers. Dieselben Pfade zeichnet die Link-Vorschaukarte (`OgImageService.Year.cs`, Wache: OgYearCardTests).
 * Maße der Zeichnung: Mitte von Ring und Fadenkreuz bei (467, 782), Figur x 162–768, y 422–1192.
 */
export const KNIGHT = {
  outline: 'M289 422L410 537L457 435L489 537Q545 538 590 556Q645 580 690 629Q722 655 742 680Q705 650 655 641Q705 690 725 730Q750 785 757 830Q766 885 767 947L687 838Q691 870 691 900L687 1007L689 1025L663 1065L665 1082Q680 1110 710 1142L722 1146L767 1192L245 1192L290 1146L305 1142L331 1084L314 1088L362 1002L390 960L432 900L449 864L452 845L451 832L432 787L367 802Q330 825 301 851L279 903L243 912L231 893L222 893L215 883L204 890L183 879L162 809L258 698L276 641L324 592Z',
  shade: 'M490 561L501 586L598 673L624 778L466 954L590 763L571 694L475 602ZM684 1007L527 1113L665 1060L688 1025Z',
  light: 'M532 589Q620 600 690 629L742 680Q705 650 652 640Q705 690 725 730Q750 785 757 830Q766 885 768 950Q752 885 740 830Q722 780 690 727Q670 692 640 660Q590 615 532 589ZM314 1089L340 1067L529 968L347 1100L312 1142L300 1146L331 1084ZM296 1140L472 1146L296 1150ZM714 1140L512 1146L714 1150ZM436 778L471 694L446 783L434 792ZM204 890L229 853L256 839L265 828L258 843L233 858L216 886ZM406 534L414 540L391 593ZM598 673L624 778L611 728Z',
  glow: 'M280 718L307 687L397 623L343 691Z',
  eye: 'M280 718L307 684L397 623L343 691Z',
  spark: 'M294 706L316 684L385 635L340 686Z',
} as const;

const VIOLET = '#cf00ff', SHADE = '#6a159c';
const CX = 467, CY = 782;

/** Rechteck als links, oben, rechts, unten. */
export type Area = readonly [number, number, number, number];
export interface Spot { x: number; y: number; scale: number }

/** Grobe Fläche der Zeichnung, gemessen von der Mitte des Rings: was davon Text berührt, zählt als Überdeckung. */
const BODY: readonly Area[] = [[-190, -368, 35, -220], [-240, -305, 240, -200], [-334, -220, 310, 180], [-290, 130, 310, 240], [-236, 220, 312, 418]];
const CROSS: readonly Area[] = [[-434, -8, 460, 8], [-8, -412, 8, -320]];
/** So viel Luft bleibt zum Text; darin liegt noch der Rand des Leuchtens. */
const AIR = 22;

/** Die berührten Flächen an einer Stelle, in Pixeln der Folie. */
export const knightAreas = (s: Spot): Area[] => [...BODY, ...CROSS].map(([l, t, r, b]) =>
  [s.x + l * s.scale, s.y + t * s.scale, s.x + r * s.scale, s.y + b * s.scale] as const);

/**
 * Größte Stelle nahe `ideal`, an der der Springer ganz in `bounds` liegt und keinen Text überdeckt. Lange Namen brauchen mehr Zeilen;
 * dann rückt er zur Seite und wird erst danach kleiner.
 */
export function placeKnight(ideal: Spot, bounds: Area, texts: readonly Area[]): Spot {
  const fits = (s: Spot) => {
    const areas = knightAreas(s);
    return areas.slice(0, BODY.length).every(([l, t, r, b]) => l >= bounds[0] && t >= bounds[1] && r <= bounds[2] && b <= bounds[3])
      && areas.every(([l, t, r, b]) => texts.every(x => r + AIR <= x[0] || l - AIR >= x[2] || b + AIR <= x[1] || t - AIR >= x[3]));
  };
  const offsets = Array.from({ length: 17 }, (_, i) => (i % 2 ? 1 : -1) * Math.ceil(i / 2) / 8);
  const spots = offsets.flatMap(dx => offsets.map(dy => [dx, dy] as const)).sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const reach = [(bounds[2] - bounds[0]) * 0.42, (bounds[3] - bounds[1]) * 0.3];
  let scale = ideal.scale;
  for (; scale > ideal.scale * 0.3; scale *= 0.96) for (const [dx, dy] of spots) {
    const s = { x: ideal.x + dx * reach[0], y: ideal.y + dy * reach[1], scale };
    if (fits(s)) return s;
  }
  return { x: ideal.x, y: ideal.y, scale };
}

/** Schwaches dunkles Wabenraster über die ganze Folie, hinter dem Springer leicht violett. */
export function knightGrid(w: number, h: number, s: Spot): string {
  const r = 34, dx = r * 1.732, dy = r * 1.5, near = 350 * s.scale;
  let out = '';
  for (let j = -1; j * dy < h + r; j++) for (let i = -1; i * dx < w + dx; i++) {
    const x = i * dx + (j % 2 ? dx / 2 : 0), y = j * dy, inside = Math.hypot(x - s.x, y - s.y) < near;
    out += polygon(hexagon(x, y, r - 2), 'none', `stroke="${inside ? '#8a1f9c' : '#27484a'}" stroke-opacity="${inside ? 0.5 : 0.4}" stroke-width="2"`);
  }
  return out;
}

let drawn = 0;

/** Der Springer. Die Kennungen von Verlauf und Filtern sind je Zeichnung neu: auf einer Seite stehen mehrere Folien-SVGs. */
export function drawKnight(s: Spot): string {
  const id = `yr-knight-${++drawn}`;
  const blur = (name: string, by: number, room: number) =>
    `<filter id="${id}-${name}" x="-${room}%" y="-${room}%" width="${100 + 2 * room}%" height="${100 + 2 * room}%"><feGaussianBlur stdDeviation="${by}"/></filter>`;
  const ring = (width: number) => `<circle cx="${CX}" cy="${CY}" r="326" stroke-width="${width}"/>`;
  return `<defs>${blur('edge', 16, 30)}${blur('eye', 9, 60)}<radialGradient id="${id}-haze"><stop offset="0" stop-color="#c0009a" stop-opacity=".55"/>`
    + '<stop offset=".75" stop-color="#7a0090" stop-opacity=".28"/><stop offset="1" stop-color="#7a0090" stop-opacity="0"/></radialGradient></defs>'
    + `<g class="knight" transform="translate(${n1(s.x)} ${n1(s.y)}) scale(${s.scale.toFixed(3)}) translate(${-CX} ${-CY})">`
    + `<circle cx="${CX}" cy="${CY}" r="400" fill="url(#${id}-haze)"/><g fill="none" stroke="#d000ff">`
    + `<g filter="url(#${id}-edge)" opacity=".7">${ring(10)}<path d="${KNIGHT.outline}" stroke="#e000c8" stroke-width="34" stroke-linejoin="round"/></g>`
    + `${ring(4)}<path d="M35 782H210M725 782H925M467 372V460" stroke-width="4"/></g>`
    + `<path d="${KNIGHT.outline}" fill="${C.black}" stroke="${VIOLET}" stroke-width="8" stroke-miterlimit="6"/>`
    + `<path d="${KNIGHT.shade}" fill="${SHADE}"/><path d="${KNIGHT.light}" fill="${VIOLET}"/>`
    + `<path d="${KNIGHT.glow}" fill="#ff1fd0" filter="url(#${id}-eye)"/><path d="${KNIGHT.eye}" fill="#e81cff"/><path d="${KNIGHT.spark}" fill="#ffc4ff"/></g>`;
}
