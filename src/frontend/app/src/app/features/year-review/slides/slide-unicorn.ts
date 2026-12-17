import { SlideFormat, hexagon, n1, polygon } from './slide-draw';

/**
 * Das EVA-Einhorn des Titelblatts (1.165.0): ein fertiges Bild mit weich ausgeblendeten Rändern, als eigene Datei erst mit der Folie geladen.
 * Maße in Bildpunkten der Datei.
 */
export const UNICORN = { file: '/assets/year-review/unicorn.webp', width: 1024, height: 1536, core: [585, 678] } as const;

/** Rechteck als links, oben, rechts, unten. */
export type Area = readonly [number, number, number, number];
/** Obere linke Ecke des Bilds auf der Folie und sein Maßstab. */
export interface Spot { x: number; y: number; scale: number }

/** Grobe Fläche der Figur: Horn in drei Stufen, Mähne, Kopf, Hals. Was davon Text berührt, zählt als Überdeckung. */
const BODY: readonly Area[] = [
  [50, 292, 170, 362], [165, 340, 290, 432], [285, 395, 420, 530], [455, 288, 560, 440], [515, 192, 780, 330], [640, 250, 912, 420],
  [310, 420, 1000, 620], [204, 610, 1008, 836], [405, 830, 945, 985], [360, 900, 890, 1105], [310, 1100, 874, 1234],
];
/** So viel Luft bleibt zwischen Figur und Text. */
const AIR = 14;

/** Wunschlage je Format: groß, am rechten Rand, Horn unter den Schriftzeichen. */
export const UNICORN_SPOT: Readonly<Record<SlideFormat, Spot>> = {
  wide: { x: 796, y: -108, scale: 0.73 }, post: { x: 391, y: 14, scale: 0.677 }, story: { x: 162, y: 176, scale: 0.897 },
};

/** Die Flächen der Figur an einer Stelle, in Pixeln der Folie. */
export const unicornAreas = (s: Spot): Area[] =>
  BODY.map(([l, t, r, b]) => [s.x + l * s.scale, s.y + t * s.scale, s.x + r * s.scale, s.y + b * s.scale] as const);

const STEPS = Array.from({ length: 25 }, (_, i) => (i - 12) / 12);
const SHIFTS = STEPS.flatMap(dx => STEPS.map(dy => [dx, dy] as const)).sort((a, b) => Math.hypot(...a) - Math.hypot(...b));

/**
 * Größte Stelle nahe der Wunschlage, an der die Figur samt Horn ganz in `bounds` liegt und keinen Text überdeckt. Lange Namen brauchen mehr
 * Zeilen; dann rückt sie zur Seite und wird erst danach kleiner.
 */
export function placeUnicorn(ideal: Spot, bounds: Area, texts: readonly Area[]): Spot {
  const fits = (s: Spot) => unicornAreas(s).every(([l, t, r, b]) => l >= bounds[0] && t >= bounds[1] && r <= bounds[2] && b <= bounds[3]
    && texts.every(x => r + AIR <= x[0] || l - AIR >= x[2] || b + AIR <= x[1] || t - AIR >= x[3]));
  const reach = [(bounds[2] - bounds[0]) * 0.2, (bounds[3] - bounds[1]) * 0.15];
  // Beim Verkleinern bleibt die Mitte der Figur, wo sie war.
  const at = (scale: number, dx: number, dy: number): Spot => ({
    x: ideal.x + UNICORN.width / 2 * (ideal.scale - scale) + dx * reach[0], y: ideal.y + UNICORN.height / 2 * (ideal.scale - scale) + dy * reach[1], scale,
  });
  let scale = ideal.scale;
  for (; scale > ideal.scale * 0.3; scale *= 0.96) for (const [dx, dy] of SHIFTS) {
    const s = at(scale, dx, dy);
    if (fits(s)) return s;
  }
  return at(scale, 0, 0);
}

/** Schwaches dunkles Wabenraster, im Bildbereich ausgespart: das Bild bringt dort eigene Waben mit. */
export function unicornGrid(w: number, h: number, s: Spot): string {
  const r = 78.9 * s.scale, dx = r * 1.732, dy = r * 1.5;
  const [left, top, right, bottom] = [s.x + 18 * s.scale, s.y + 108 * s.scale, s.x + UNICORN.width * s.scale - r, s.y + 1336 * s.scale];
  let out = '';
  for (let j = -1; j * dy < h + r; j++) for (let i = -1; i * dx < w + dx; i++) {
    const x = i * dx + (j % 2 ? dx / 2 : 0), y = j * dy;
    if (x > left && x < right && y > top && y < bottom) continue;
    out += polygon(hexagon(x, y, r - 1.5), 'none', 'stroke="#1d4a45" stroke-opacity="0.45" stroke-width="2"');
  }
  return out;
}

/** Feste Maße: die Folie springt nicht, wenn das Bild nachkommt. */
export const drawUnicorn = (s: Spot): string =>
  `<image class="unicorn" href="${UNICORN.file}" x="${n1(s.x)}" y="${n1(s.y)}" width="${n1(UNICORN.width * s.scale)}" height="${n1(UNICORN.height * s.scale)}"/>`;

/** Wo auf der Folie der leuchtende Kern des Bilds liegt; `null` auf Folien ohne das Einhorn. */
export function unicornCore(svg: string): [number, number] | null {
  const m = /<image class="unicorn" [^>]*? x="([^"]+)" y="([^"]+)" width="([^"]+)"/.exec(svg);
  if (!m) return null;
  const [x, y, width] = m.slice(1).map(Number), scale = width / UNICORN.width;
  return [Math.round(x + UNICORN.core[0] * scale), Math.round(y + UNICORN.core[1] * scale)];
}
