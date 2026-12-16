/**
 * Zeichenhilfen der Folien: reine Zeichenketten aus SVG, ohne Angular und ohne foreignObject. Anzeige und PNG-Export
 * nehmen dieselbe Zeichenkette, deshalb steht jede Maßangabe in Attributen, nie in CSS.
 */
export type SlideFormat = 'wide' | 'post' | 'story';

export const SLIDE_SIZE: Readonly<Record<SlideFormat, readonly [number, number]>> = {
  wide: [1600, 900], post: [1080, 1080], story: [1080, 1920],
};

/** Farben der Folien — bewusst eigene, unabhängig vom hellen/dunklen Thema (DESIGN 8.1 „Jahresrückblick“). */
export const C = {
  orange: '#f58a1f', red: '#f0201a', green: '#5ee59b', blue: '#6fb1ff', cream: '#f6ece0', grey: '#8d8378', line: '#6b3d14',
  track: '#1d0f05', trackGreen: '#170b08', trackRed: '#240806', black: '#000',
} as const;

/** Schriftfamilien: SANS = Texte und Zahlen, SERIF = Titelblatt, KANJI = japanische Überschriften (nur deren Zeichen). */
export const SANS = 'YearReviewSans', SERIF = 'YearReviewSerif', KANJI = 'YearReviewKanji';
export type Family = 'sans' | 'serif' | 'kanji';
const FAMILY: Record<Family, string> = {
  sans: `${SANS},'Arial Narrow',sans-serif`, serif: `${SERIF},Georgia,serif`, kanji: `${KANJI},serif`,
};

/** Breite eines Textes in Pixeln. */
export type Measure = (text: string, size: number, weight: number, family: Family) => number;

/** Misst mit einer Zeichenfläche; ohne eine (Test ohne 2D-Kontext) geschätzt. */
export function canvasMeasure(): Measure {
  const ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  return (text, size, weight, family) => {
    if (!ctx) return text.length * size * 0.45;
    // Bei kleiner Schrift runden manche Browser — deshalb immer bei 100 px messen.
    ctx.font = `${weight} 100px ${FAMILY[family]}`;
    return ctx.measureText(text).width * size / 100;
  };
}

/** Nutzertexte (Name, Kurs, Turnier, Gegner) gehen NUR hierüber ins SVG; Steuerzeichen sind in XML verboten. */
export function esc(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if ((code < 32 && code !== 9 && code !== 10) || code === 0xfffe || code === 0xffff || (code >= 0xd800 && code <= 0xdfff)) continue;
    out += ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : ch === "'" ? '&#39;' : ch;
  }
  return out;
}

export const n1 = (v: number): string => String(Math.round(v * 10) / 10);

export interface TextOptions {
  size: number;
  color?: string;
  weight?: 500 | 600 | 700 | 900;
  anchor?: 'start' | 'middle' | 'end';
  family?: Family;
  /** Waagrecht gestaucht (Überschriften in Serifen/Japanisch). */
  squeeze?: number;
}

export function text(x: number, y: number, value: string, o: TextOptions): string {
  const { size, color = C.cream, weight = 600, anchor = 'start', family = 'sans', squeeze } = o;
  const at = squeeze ? `transform="translate(${n1(x)} ${n1(y)}) scale(${squeeze} 1)"` : `x="${n1(x)}" y="${n1(y)}"`;
  return `<text ${at} font-family="${FAMILY[family]}" font-size="${n1(size)}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${esc(value)}</text>`;
}

export const rect = (x: number, y: number, w: number, h: number, fill: string, extra = ''): string =>
  `<rect x="${n1(x)}" y="${n1(y)}" width="${n1(Math.max(0, w))}" height="${n1(Math.max(0, h))}" fill="${fill}"${extra ? ' ' + extra : ''}/>`;

export const polygon = (points: readonly (readonly [number, number])[], fill: string, extra = ''): string =>
  `<polygon points="${points.map(([x, y]) => n1(x) + ',' + n1(y)).join(' ')}" fill="${fill}"${extra ? ' ' + extra : ''}/>`;

export const hexagon = (cx: number, cy: number, r: number): [number, number][] =>
  Array.from({ length: 6 }, (_, i) => {
    const a = Math.PI / 6 + i * Math.PI / 3;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });

export class TextFit {
  constructor(private readonly measure: Measure) {}

  width(value: string, o: TextOptions): number {
    return this.measure(value, o.size, o.weight ?? 600, o.family ?? 'sans') * (o.squeeze ?? 1);
  }

  /** Passt die Größe an die Breite an; unter `min` wird gekürzt („…“). */
  fit(value: string, max: number, o: TextOptions, min = o.size * 0.7): { value: string; size: number } {
    const w = this.width(value, o);
    if (w <= max) return { value, size: o.size };
    const size = Math.max(min, Math.floor(o.size * max / w));
    return { value: this.cut(value, max, { ...o, size }), size };
  }

  cut(value: string, max: number, o: TextOptions): string {
    if (this.width(value, o) <= max) return value;
    const chars = Array.from(value);
    while (chars.length > 1 && this.width(chars.join('').trimEnd() + '…', o) > max) chars.pop();
    return chars.join('').trimEnd() + '…';
  }

  /** Höchstens `lines` Zeilen, möglichst gleich lang; was nicht passt, wird in der letzten gekürzt. */
  wrap(value: string, max: number, o: TextOptions, lines = 2): string[] {
    if (this.width(value, o) <= max) return [value];
    const words = value.split(/\s+/).filter(Boolean);
    let limit = max;
    const greedy = (w: number) => {
      const out: string[] = [];
      for (const word of words) {
        const joined = out.length ? out[out.length - 1] + ' ' + word : word;
        if (out.length && this.width(joined, o) <= w) out[out.length - 1] = joined; else out.push(word);
      }
      return out;
    };
    let best = greedy(limit);
    if (best.length <= lines) {
      // enger setzen, solange es bei derselben Zeilenzahl bleibt: ausgeglichene Zeilen statt eines einzelnen Wortes
      const count = best.length;
      while (limit > max * 0.4) {
        limit -= max * 0.04;
        const tighter = greedy(limit);
        if (tighter.length > count || tighter.some(l => this.width(l, o) > limit)) break;
        best = tighter;
      }
      return best.map(l => this.cut(l, max, o));
    }
    return [...best.slice(0, lines - 1), best.slice(lines - 1).join(' ')].map(l => this.cut(l, max, o));
  }

  /** `text` in passender Größe. */
  draw(x: number, y: number, value: string, max: number, o: TextOptions, min?: number): string {
    const f = this.fit(value, max, o, min);
    return text(x, y, f.value, { ...o, size: f.size });
  }
}
