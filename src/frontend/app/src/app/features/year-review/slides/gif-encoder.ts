/**
 * GIF89a schreiben — reine Rechnung ohne DOM, läuft im Worker (`slide-gif.worker.ts`). Jedes Bild bringt seine eigene Palette mit (256 Farben),
 * sonst müssten sich Einhorn, grüne und rote Folien eine teilen.
 */
export interface GifImage { rgba: Uint8ClampedArray; width: number; height: number; /** Anzeigedauer in Millisekunden. */ ms: number }

const COLORS = 256;
/** Farben werden in 64 Stufen je Kanal gezählt, im Dunkeln feiner als im Hellen: dort fielen Streifen in den Verläufen auf. */
const LEVEL = Uint8Array.from({ length: 256 }, (_, v) => Math.round(Math.pow(v / 255, 0.6) * 63));
const binOf = (r: number, g: number, b: number) => LEVEL[r] << 12 | LEVEL[g] << 6 | LEVEL[b];

/** Höchstens 256 Farben für ein Bild und je Bildpunkt die Nummer der nächsten. */
export function quantize(rgba: Uint8ClampedArray): { palette: Uint8Array; pixels: Uint8Array } {
  const size = rgba.length / 4, bins = new Uint32Array(size), sum = new Float64Array(4 << 18);
  for (let i = 0, p = 0; i < size; i++, p += 4) {
    const bin = bins[i] = binOf(rgba[p], rgba[p + 1], rgba[p + 2]), s = bin * 4;
    sum[s] += rgba[p]; sum[s + 1] += rgba[p + 1]; sum[s + 2] += rgba[p + 2]; sum[s + 3]++;
  }
  const used: number[] = [];
  for (let bin = 0; bin < 1 << 18; bin++) if (sum[bin * 4 + 3]) used.push(bin);
  // Mittlere Farbe und Häufigkeit je belegter Stufe
  const color = new Float64Array(used.length * 4);
  used.forEach((bin, i) => {
    const n = color[i * 4 + 3] = sum[bin * 4 + 3];
    for (let c = 0; c < 3; c++) color[i * 4 + c] = sum[bin * 4 + c] / n;
  });

  const centers = refine(color, split(color));
  const palette = new Uint8Array(COLORS * 3), nearest = new Uint8Array(1 << 18);
  centers.forEach((v, i) => { palette[i] = Math.round(v); });
  used.forEach((bin, i) => { nearest[bin] = closest(color, i, centers); });
  return { palette, pixels: Uint8Array.from(bins, bin => nearest[bin]) };
}

function closest(color: Float64Array, i: number, centers: Float64Array): number {
  const r = color[i * 4], g = color[i * 4 + 1], b = color[i * 4 + 2];
  let best = 0, min = Infinity;
  for (let k = 0; k < centers.length; k += 3) {
    const d = (centers[k] - r) ** 2 + (centers[k + 1] - g) ** 2 + (centers[k + 2] - b) ** 2;
    if (d < min) { min = d; best = k / 3; }
  }
  return best;
}

interface Box { items: number[]; gain: number; left: number[]; right: number[] }

/** Teilt immer dort, wo es den Farbfehler am meisten senkt. Ergebnis: die Mittelwerte der Teile. */
function split(color: Float64Array): Float64Array {
  const boxes = [cut(color, Array.from({ length: color.length / 4 }, (_, i) => i))];
  while (boxes.length < COLORS) {
    const at = boxes.reduce((m, b, i) => b.gain > boxes[m].gain ? i : m, 0), box = boxes[at];
    if (!(box.gain > 0)) break;
    boxes[at] = cut(color, box.left);
    boxes.push(cut(color, box.right));
  }
  return Float64Array.from(boxes.flatMap(b => {
    const s = total(color, b.items);
    return [s[0] / s[3], s[1] / s[3], s[2] / s[3]];
  }));
}

function total(color: Float64Array, items: readonly number[]): [number, number, number, number] {
  const s: [number, number, number, number] = [0, 0, 0, 0];
  for (const i of items) {
    const n = color[i * 4 + 3];
    s[0] += color[i * 4] * n; s[1] += color[i * 4 + 1] * n; s[2] += color[i * 4 + 2] * n; s[3] += n;
  }
  return s;
}

/** Beste Trennstelle einer Farbgruppe längs der Achse mit der größten Streuung. */
function cut(color: Float64Array, items: number[]): Box {
  const none = { items, gain: 0, left: [], right: [] };
  if (items.length < 2) return none;
  const s = total(color, items), spread = [0, 0, 0];
  for (const i of items) for (let c = 0; c < 3; c++) spread[c] += (color[i * 4 + c] - s[c] / s[3]) ** 2 * color[i * 4 + 3];
  const axis = spread.indexOf(Math.max(...spread));
  if (!spread[axis]) return none;
  const order = [...items].sort((a, b) => color[a * 4 + axis] - color[b * 4 + axis]);
  let sum = 0, n = 0, gain = 0, at = 1;
  for (let k = 0; k < order.length - 1; k++) {
    const w = color[order[k] * 4 + 3];
    sum += color[order[k] * 4 + axis] * w; n += w;
    const g = (sum / n - (s[axis] - sum) / (s[3] - n)) ** 2 * n * (s[3] - n) / s[3];
    if (g > gain) { gain = g; at = k + 1; }
  }
  return { items, gain, left: order.slice(0, at), right: order.slice(at) };
}

/** Zwei Runden Nachziehen: jede Farbe zur nächsten Mitte, jede Mitte zum Mittel ihrer Farben. */
function refine(color: Float64Array, centers: Float64Array): Float64Array {
  for (let round = 0; round < 2; round++) {
    const groups: number[][] = Array.from({ length: centers.length / 3 }, () => []);
    for (let i = 0; i < color.length / 4; i++) groups[closest(color, i, centers)].push(i);
    groups.forEach((items, k) => {
      if (!items.length) return;
      const s = total(color, items);
      for (let c = 0; c < 3; c++) centers[k * 3 + c] = s[c] / s[3];
    });
  }
  return centers;
}

/** Wächst beim Schreiben mit. */
class Bytes {
  private buffer = new Uint8Array(1 << 16);
  length = 0;
  push(v: number): void {
    if (this.length === this.buffer.length) {
      const bigger = new Uint8Array(this.buffer.length * 2);
      bigger.set(this.buffer);
      this.buffer = bigger;
    }
    this.buffer[this.length++] = v;
  }
  done(): Uint8Array<ArrayBuffer> { return this.buffer.slice(0, this.length); }
}

/** LZW wie in GIF: Codes wachsen von 9 auf 12 Bit, danach beginnt die Tabelle neu. */
function lzw(pixels: Uint8Array): Uint8Array {
  const CLEAR = 256, END = 257, out = new Bytes(), table = new Uint16Array(4096 * 256);
  let next = 258, bits = 9, hold = 0, held = 0;
  const emit = (code: number) => {
    hold |= code << held;
    held += bits;
    while (held >= 8) { out.push(hold & 255); hold >>>= 8; held -= 8; }
  };
  emit(CLEAR);
  let code = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const entry = code << 8 | pixels[i];
    if (table[entry]) { code = table[entry]; continue; }
    emit(code);
    if (next < 4096) {
      table[entry] = next;
      if (next++ === 1 << bits) bits++;
    } else {
      emit(CLEAR);
      table.fill(0);
      next = 258; bits = 9;
    }
    code = pixels[i];
  }
  emit(code);
  if (next === 1 << bits && bits < 12) bits++;
  emit(END);
  if (held) out.push(hold & 255);
  return out.done();
}

const u16 = (v: number) => [v & 255, v >> 8];

/** Ein Bild der Folge: Anzeigedauer, eigene Palette, Bildpunkte. */
export function gifFrame({ rgba, width, height, ms }: GifImage): Uint8Array<ArrayBuffer> {
  const { palette, pixels } = quantize(rgba), data = lzw(pixels), out = new Bytes();
  const push = (values: Iterable<number>) => { for (const v of values) out.push(v); };
  push([0x21, 0xf9, 4, 4, ...u16(Math.round(ms / 10)), 0, 0]);
  push([0x2c, 0, 0, 0, 0, ...u16(width), ...u16(height), 0x87]);
  push(palette);
  out.push(8);
  for (let i = 0; i < data.length; i += 255) {
    const block = data.subarray(i, i + 255);
    out.push(block.length);
    push(block);
  }
  out.push(0);
  return out.done();
}

/** Setzt die Bilder zu einer Datei zusammen, die endlos läuft. */
export function gifFile(width: number, height: number, frames: readonly Uint8Array<ArrayBuffer>[]): Blob {
  const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));
  const head = [...ascii('GIF89a'), ...u16(width), ...u16(height), 0x70, 0, 0, 0x21, 0xff, 11, ...ascii('NETSCAPE2.0'), 3, 1, 0, 0, 0];
  return new Blob([Uint8Array.from(head), ...frames, Uint8Array.of(0x3b)], { type: 'image/gif' });
}
