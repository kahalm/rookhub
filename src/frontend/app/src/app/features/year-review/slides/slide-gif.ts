import { GifImage, gifFile } from './gif-encoder';
import { SLIDE_SIZE, SlideFormat } from './slide-draw';
import { drawSlide } from './slide-export';

/** Breite des GIF; die Höhe folgt dem Format. */
export const GIF_WIDTH = 720;
/** Eine Folie des GIF. */
export interface GifSlide { svg: string; title: boolean }
/** Standzeit je Folie; das Titelblatt ist schneller gelesen. */
export const TITLE_MS = 2000, SLIDE_MS = 3000;

/**
 * Die übergebenen Folien als endlos laufendes GIF mit harten Wechseln (jedes Übergangsbild kostete so viel wie eine ganze Folie). Wird erst auf
 * Antippen nachgeladen. `signal` bricht ab; dann wirft es wie bei jedem anderen Fehler.
 */
export async function slidesGif(slides: readonly GifSlide[], format: SlideFormat, signal: AbortSignal, progress: (done: number) => void): Promise<Blob> {
  const [w, h] = SLIDE_SIZE[format], width = GIF_WIDTH, height = Math.round(h * width / w);
  const worker = new Worker(new URL('./slide-gif.worker', import.meta.url), { type: 'module' });
  try {
    const frames: Uint8Array<ArrayBuffer>[] = [];
    for (const [i, { svg, title }] of slides.entries()) {
      const canvas = await drawSlide(svg, format, width);
      signal.throwIfAborted();
      const rgba = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
      frames.push(await encode(worker, { rgba, width, height, ms: title ? TITLE_MS : SLIDE_MS }, signal));
      progress(i + 1);
    }
    return gifFile(width, height, frames);
  } finally {
    worker.terminate();
  }
}

function encode(worker: Worker, image: GifImage, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    worker.onmessage = ({ data }: MessageEvent<Uint8Array<ArrayBuffer>>) => { signal.removeEventListener('abort', stop); resolve(data); };
    worker.onerror = () => { signal.removeEventListener('abort', stop); reject(new Error('gif worker')); };
    worker.postMessage(image, [image.rgba.buffer]);
  });
}
