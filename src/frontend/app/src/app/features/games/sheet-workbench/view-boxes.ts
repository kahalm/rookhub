/**
 * Kästen auf einem WEITEREN Foto derselben Seite (1.146.0, Wunsch 2026-12-12: „das hab ich 2 formulare, würde auch im
 * gezoomten gern hin und herschalten"). Das zweite Foto ist meist das Exemplar des Gegners — dasselbe vorgedruckte Formular,
 * aber anders fotografiert. Die Lesung kennt den Kasten jedes Eintrags auf dem Hauptfoto (`boxes`) und, wenn der Leser sie
 * mitgeliefert hat, auch Kästen auf dem weiteren Foto (`viewBoxes[view][eintrag]`, 0..1000 des aufrechten Fotos).
 *
 * Fehlt der Kasten eines Eintrags auf dem weiteren Foto, wird er übertragen: aus allen Einträgen derselben Seite, die auf
 * BEIDEN Fotos einen Kasten haben, eine affine Abbildung Hauptfoto → weiteres Foto (kleinste Quadrate über die Mittelpunkte)
 * — dasselbe Raster, nur verschoben, gedreht, gestreckt. Schon drei gut verteilte Ankerpunkte genügen.
 */

import type { CropView } from '../game-edit.util';

export type Box = readonly number[];

/** Ergebnis für einen Eintrag: der Kasten auf dem weiteren Foto und ob er gelesen (`read`) oder übertragen (`mapped`) ist. */
export interface ViewBox {
  box: number[];
  source: 'read' | 'mapped';
}

const ok = (b: Box | null | undefined): b is Box => !!b && b.length === 4 && b[2] > b[0] && b[3] > b[1];

/** Affine Abbildung (x, y) → (a·x + b·y + c, d·x + e·y + f) aus Punktpaaren; `null` bei weniger als 3 oder kollinearen Punkten. */
export function fitAffine(pairs: readonly (readonly [number, number, number, number])[]): number[] | null {
  if (pairs.length < 3) return null;
  // Normalgleichungen für [x y 1] · [a b c]ᵀ = u bzw. = v
  let sxx = 0, sxy = 0, sx = 0, syy = 0, sy = 0;
  let sxu = 0, syu = 0, su = 0, sxv = 0, syv = 0, sv = 0;
  const n = pairs.length;
  for (const [x, y, u, v] of pairs) {
    sxx += x * x; sxy += x * y; sx += x; syy += y * y; sy += y;
    sxu += x * u; syu += y * u; su += u; sxv += x * v; syv += y * v; sv += v;
  }
  const m = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
  const det = (a: number[][]) =>
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const d = det(m);
  // kollinear (alle Anker in einer Zeile oder Spalte): die zweite Richtung ist nicht bestimmt
  if (Math.abs(d) < 1e-6 * Math.max(1, sxx * syy)) return null;
  const solve = (r: number[]) => [0, 1, 2].map(col => det(m.map((row, i) => row.map((val, j) => (j === col ? r[i] : val)))) / d);
  const [a, b, c] = solve([sxu, syu, su]);
  const [dd, e, f] = solve([sxv, syv, sv]);
  return [a, b, c, dd, e, f];
}

/**
 * Der Kasten von Eintrag `w` auf dem weiteren Foto: gelesen, sonst über die Ankerpunkte derselben Seite übertragen,
 * sonst `null`. `pages[i]` = Seite des Eintrags (fehlt = 1).
 */
export function viewBoxFor(w: number, boxes: readonly (Box | null)[], viewBoxes: readonly (Box | null)[] | undefined,
                           pages: readonly number[]): ViewBox | null {
  const own = viewBoxes?.[w];
  if (ok(own)) return { box: [...own], source: 'read' };
  const main = boxes[w];
  if (!ok(main) || !viewBoxes) return null;
  const pageOf = (i: number) => (pages[i] && pages[i] > 1 ? pages[i] : 1);
  const page = pageOf(w);
  const pairs: [number, number, number, number][] = [];
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i], b = viewBoxes[i];
    if (i === w || pageOf(i) !== page || !ok(a) || !ok(b)) continue;
    pairs.push([(a[0] + a[2]) / 2, (a[1] + a[3]) / 2, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2]);
  }
  const t = fitAffine(pairs);
  if (!t) return null;
  const map = (x: number, y: number): [number, number] => [t[0] * x + t[1] * y + t[2], t[3] * x + t[4] * y + t[5]];
  const corners = [map(main[0], main[1]), map(main[2], main[1]), map(main[0], main[3]), map(main[2], main[3])];
  const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
  const clamp = (v: number) => Math.round(Math.min(1000, Math.max(0, v)));
  const box = [clamp(Math.min(...xs)), clamp(Math.min(...ys)), clamp(Math.max(...xs)), clamp(Math.max(...ys))];
  return ok(box) ? { box, source: 'mapped' } : null;
}

/**
 * Ohne jeden Kasten auf dem weiteren Foto: dieselbe Stelle wie auf dem Hauptfoto, aber großzügig (gut drei Zeilen darüber und
 * darunter, ein Stück der Nachbarspalten) — das andere Foto ist anders aufgenommen, die Zeile liegt selten genau gleich. Der
 * Bereich wird als Ganzes gezeigt (`frameView`), ohne Markierung.
 */
export function roughBox(main: Box | null | undefined): number[] | null {
  if (!ok(main)) return null;
  const bw = main[2] - main[0], bh = main[3] - main[1];
  const clamp = (v: number) => Math.round(Math.min(1000, Math.max(0, v)));
  const dx = Math.max(bw * 0.8, 50), dy = Math.max(bh * 3.5, 70);
  return [clamp(main[0] - dx), clamp(main[1] - dy), clamp(main[2] + dx), clamp(main[3] + dy)];
}

/** Genau `region` (0..1000) als Ausschnitt, ohne weiteren Rand — Werte wie `cropView`, die Markierung deckt alles. */
export function frameView(region: Box, naturalW: number, naturalH: number): CropView | null {
  if (!ok(region) || naturalW <= 0 || naturalH <= 0) return null;
  const [x0, y0, x1, y1] = region;
  const cw = x1 - x0, ch = y1 - y0;
  const pct = (v: number) => Math.round(v * 1000) / 1000;
  return { aspect: pct((cw * naturalW) / (ch * naturalH)), imgW: pct((1000 / cw) * 100), imgH: pct((1000 / ch) * 100),
    left: pct((-x0 / cw) * 100), top: pct((-y0 / ch) * 100), markLeft: 0, markTop: 0, markW: 100, markH: 100 };
}
