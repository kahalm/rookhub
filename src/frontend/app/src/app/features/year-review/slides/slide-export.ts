import { SLIDE_SIZE, SlideFormat } from './slide-draw';
import { embedAssets } from './slide-fonts';
import { unicornCore } from './slide-unicorn';

/** So oft wird nachgesehen, ob das Einhorn gezeichnet ist (je 100 ms). */
const TRIES = 30;

/**
 * Folie auf eine Zeichenfläche, Schriften und Einhorn eingebettet, in Originalgröße oder auf `width` verkleinert. Fehlt das Einhorn,
 * scheitert es, statt ein Bild ohne es zu liefern.
 */
export async function drawSlide(svg: string, format: SlideFormat, width: number = SLIDE_SIZE[format][0]): Promise<HTMLCanvasElement> {
  const scale = width / SLIDE_SIZE[format][0], height = Math.round(SLIDE_SIZE[format][1] * scale);
  const url = URL.createObjectURL(new Blob([await embedAssets(svg)], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    // Safari meldet das Bild fertig, bevor die eingebetteten Schriften gesetzt sind.
    await new Promise(resolve => setTimeout(resolve, 120));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(img, 0, 0, width, height);
    // Ein Bild IM Bild kann nach decode() noch fehlen: neu zeichnen, bis sein heller Kern da ist.
    const core = unicornCore(svg);
    for (let i = 0; core && !ctx.getImageData(Math.round(core[0] * scale), Math.round(core[1] * scale), 1, 1).data.slice(0, 3).some(v => v > 100); i++) {
      if (i === TRIES) throw new Error('unicorn missing');
      await new Promise(resolve => setTimeout(resolve, 100));
      ctx.drawImage(img, 0, 0, width, height);
    }
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Folie als PNG in Originalgröße (Story 1080 × 1920, Post 1080 × 1080). */
export async function slidePng(svg: string, format: SlideFormat): Promise<Blob> {
  const canvas = await drawSlide(svg, format);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('toBlob')), 'image/png'));
}

/** Kann das Gerät Bilder dieser Art teilen? (Nur über https und mit passendem Browser.) */
export function canShareImages(nav: Navigator = navigator, type: 'image/png' | 'image/gif' = 'image/png'): boolean {
  try {
    return typeof nav.share === 'function' && typeof nav.canShare === 'function'
      && nav.canShare({ files: [new File([''], type.replace('image/', 'a.'), { type })] });
  } catch { return false; }
}

export type ShareImageResult = 'shared' | 'aborted' | 'retry' | 'failed';

export async function shareImage(blob: Blob, name: string, title: string, nav: Navigator = navigator): Promise<ShareImageResult> {
  try {
    await nav.share({ files: [new File([blob], name, { type: blob.type })], title });
    return 'shared';
  } catch (e) {
    const error = (e as { name?: string } | null)?.name;
    // NotAllowedError: das Zeichnen dauerte länger, als der Browser dem Antippen zurechnet — das Bild liegt jetzt bereit.
    return error === 'AbortError' ? 'aborted' : error === 'NotAllowedError' ? 'retry' : 'failed';
  }
}
