import { KANJI, SANS, SERIF } from './slide-draw';
import { UNICORN } from './slide-unicorn';

/** Schriften der Folien, selbst ausgeliefert (Lizenz: OFL.txt daneben). */
const DIR = '/assets/year-review/fonts/';
const LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const VIETNAMESE = 'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB';
const RANGES = [['latin', LATIN], ['latin-ext', LATIN_EXT], ['vietnamese', VIETNAMESE]] as const;

export interface SlideFont { family: string; weight: number; file: string; range: string }

export const SLIDE_FONTS: readonly SlideFont[] = [
  ...[500, 600, 700].flatMap(weight => RANGES.map(([set, range]) => ({ family: SANS, weight, file: `barlow-condensed-${set}-${weight}-normal.woff2`, range }))),
  ...RANGES.map(([set, range]) => ({ family: SERIF, weight: 900, file: `noto-serif-jp-${set}-900-normal.woff2`, range })),
  { family: KANJI, weight: 900, file: 'noto-serif-jp-slides-900-normal.woff2', range: 'U+3000-9FFF' },
];

let registered = false;
/** Meldet die Schriften an und lädt die, die `sample` braucht. Scheitert es, zeichnet die Ersatzschrift. */
export async function loadSlideFonts(sample: string): Promise<void> {
  if (typeof FontFace === 'undefined' || !document.fonts) return;
  if (!registered) {
    registered = true;
    for (const f of SLIDE_FONTS) document.fonts.add(new FontFace(f.family, `url(${DIR}${f.file}) format('woff2')`, { weight: String(f.weight), unicodeRange: f.range }));
  }
  const faces = [...new Map(SLIDE_FONTS.map(f => [`${f.weight} 40px ${f.family}`, f])).keys()];
  await Promise.all(faces.map(face => document.fonts.load(face, face.endsWith(KANJI) ? '年' : 'Aa0 ' + sample).catch(() => [])));
}

const covers = (range: string, code: number): boolean => range.split(',').some(part => {
  const [from, to = from] = part.slice(2).split('-');
  return code >= parseInt(from, 16) && code <= parseInt(to, 16);
});

/** Welche Schriftdateien ein SVG braucht: je Textknoten Familie, Schnitt und Zeichen. */
export function fontsOf(svg: string): SlideFont[] {
  const used = new Set<SlideFont>();
  for (const el of Array.from(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelectorAll('text'))) {
    const family = el.getAttribute('font-family') ?? '', weight = Number(el.getAttribute('font-weight'));
    const codes = Array.from(new Set(Array.from(el.textContent ?? ''))).map(c => c.codePointAt(0) ?? 0);
    for (const f of SLIDE_FONTS) if (f.weight === weight && family.startsWith(f.family) && codes.some(c => covers(f.range, c))) used.add(f);
  }
  return [...used];
}

/** Schon geholte Dateien; ausgeführt nur für die Tests. */
export const assetCache = new Map<string, Promise<string>>();
/** Datei als data-URI; der Typ steht fest, weil nicht jeder Server woff2 und webp richtig meldet. */
function dataUri(path: string, type: string): Promise<string> {
  let uri = assetCache.get(path);
  if (!uri) {
    uri = fetch(path).then(r => {
      if (!r.ok) throw new Error(`${path}: ${r.status}`);
      return r.blob();
    }).then(blob => new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*/, `data:${type};base64`));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    }));
    uri.catch(() => assetCache.delete(path));
    assetCache.set(path, uri);
  }
  return uri;
}

/** SVG mit eingebetteten Schriften und eingebettetem Einhorn: ein Bild darf nichts nachladen, sonst käme die Ersatzschrift und das Einhorn fehlte. */
export async function embedAssets(svg: string): Promise<string> {
  const [unicorn, ...css] = await Promise.all([
    svg.includes(`href="${UNICORN.file}"`) ? dataUri(UNICORN.file, 'image/webp') : '',
    ...fontsOf(svg).map(async f =>
      `@font-face{font-family:'${f.family}';font-weight:${f.weight};src:url(${await dataUri(DIR + f.file, 'font/woff2')}) format('woff2');unicode-range:${f.range}}`),
  ]);
  return svg.replace(`href="${UNICORN.file}"`, () => `href="${unicorn}"`).replace('>', () => `><style>${css.join('')}</style>`);
}
