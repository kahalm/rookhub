import { GrayImage } from '../../../shared/chess/board-finder';
import { BoardHomography, Corners, CropPlan, Pt, orderCorners, rotateCorners, toCrop } from '../../../shared/chess/board-homography';

/** Ein Foto, aufrecht gezeichnet (EXIF-Drehung verrechnet) — alle Koordinaten danach beziehen sich auf `canvas`. */
export interface WorkPhoto { canvas: HTMLCanvasElement; url: string; width: number; height: number; }

/** Längste Seite, mit der gearbeitet wird: größere Kamerabilder sprengen am Handy den Speicher, und ein Brett in 4 096 px
 *  liegt weit über dem, was der Ausschnitt (2 200 px) hergibt. */
const WORK_EDGE = 4096;

/** Foto öffnen; wirft, wenn der Browser es nicht anzeigen kann (z. B. HEIC in Chrome). */
export async function openPhoto(file: Blob): Promise<WorkPhoto> {
  const source = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = source;
    await img.decode();
    const scale = Math.min(1, WORK_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await toJpeg(canvas, 0.9);
    return { canvas, url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height };
  } finally {
    URL.revokeObjectURL(source);
  }
}

/** Den Brettausschnitt zeichnen: nur was im Umriss liegt, der Rest wird grau — das ist alles, was das Gerät verlässt. */
export async function cutOut(photo: CanvasImageSource, plan: CropPlan): Promise<{ blob: Blob; width: number; height: number }> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(plan.width * plan.scale);
  canvas.height = Math.round(plan.height * plan.scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.beginPath();
  plan.outline.forEach((p, i) => { const q = toCrop(p, plan); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
  ctx.closePath();
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(photo, plan.x, plan.y, plan.width, plan.height, 0, 0, canvas.width, canvas.height);
  return { blob: await toJpeg(canvas, 0.88), width: canvas.width, height: canvas.height };
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => b ? resolve(b) : reject(new Error('toBlob')), 'image/jpeg', quality));
}

/**
 * Liegt a1 auf einem HELLEN Feld? Dann ist das Brett um 90° verdreht zugeordnet. Verglichen wird die Helligkeit der Felder
 * an je vier Punkten nahe den Feldecken (in der Mitte stehen die Figuren), Median je Feld. `null` = nicht zu entscheiden.
 */
export function a1IsLight(photo: HTMLCanvasElement, h: BoardHomography): boolean | null {
  const ctx = photo.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const light: number[] = [], dark: number[] = [];
  for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) {
    const values: number[] = [];
    for (const [du, dv] of [[0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85]]) {
      const p = h.toPhoto(f + du, r + dv);
      const x = Math.round(p.x), y = Math.round(p.y);
      if (x < 0 || y < 0 || x >= photo.width || y >= photo.height) continue;
      const d = ctx.getImageData(x, y, 1, 1).data;
      values.push(0.299 * d[0] + 0.587 * d[1] + 0.114 * d[2]);
    }
    if (values.length) ((f + r) % 2 ? light : dark).push(median(values));
  }
  if (light.length < 8 || dark.length < 8) return null;
  const diff = median(light) - median(dark);
  return Math.abs(diff) < 15 ? null : diff < 0;
}

/** Vier Punkte in beliebiger Reihenfolge → a1, a8, h8, h1, mit a1 auf einem dunklen Feld. */
export function orderOnPhoto(points: Pt[], photo: HTMLCanvasElement): Corners {
  const c = orderCorners(points), h = BoardHomography.from(c);
  return h && a1IsLight(photo, h) ? rotateCorners(c) : c;
}

/** Das Foto als Graubild mit höchstens `edge` Pixeln Kantenlänge (für die Brettsuche). */
export function grayOf(photo: HTMLCanvasElement, edge: number): GrayImage | null {
  const scale = Math.min(1, edge / Math.max(photo.width, photo.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(photo.width * scale));
  canvas.height = Math.max(1, Math.round(photo.height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
  const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const data = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0, o = 0; i < data.length; i++, o += 4) data[i] = Math.round(0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]);
  return { data, width: canvas.width, height: canvas.height };
}

function median(v: number[]): number { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }
