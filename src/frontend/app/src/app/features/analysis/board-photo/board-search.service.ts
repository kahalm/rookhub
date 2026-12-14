import { Injectable } from '@angular/core';
import { FIND_EDGE, GrayImage } from '../../../shared/chess/board-finder';
import { Corners } from '../../../shared/chess/board-homography';
import { grayOf, orderOnPhoto } from './board-photo-image';

/** So lange darf die Suche dauern; währenddessen kann man längst selbst tippen. */
const TIMEOUT_MS = 20_000;

/**
 * Sucht das Brett auf dem Foto, ganz im Browser: das Foto verlässt dafür das Gerät nicht. `null` = nicht sicher gefunden (auch bei
 * Abbruch, Zeitüberschreitung oder ohne Worker — im Hauptthread würde die Oberfläche stehen bleiben).
 */
@Injectable({ providedIn: 'root' })
export class BoardSearchService {
  async find(photo: HTMLCanvasElement, abort: AbortSignal): Promise<Corners | null> {
    const gray = grayOf(photo, FIND_EDGE);
    const found = gray && await this.run(gray, abort);
    if (!gray || !found) return null;
    // Pixelmitten des verkleinerten Bilds → Fotokoordinaten
    const sx = photo.width / gray.width, sy = photo.height / gray.height;
    return orderOnPhoto(found.map(p => ({ x: (p.x + 0.5) * sx, y: (p.y + 0.5) * sy })), photo);
  }

  private run(gray: GrayImage, abort: AbortSignal): Promise<Corners | null> {
    return new Promise(resolve => {
      if (abort.aborted || typeof Worker === 'undefined') { resolve(null); return; }
      let worker: Worker;
      try { worker = new Worker(new URL('../../../shared/chess/board-finder.worker', import.meta.url), { type: 'module' }); }
      catch { resolve(null); return; }
      const stop = () => end(null);
      const timer = setTimeout(stop, TIMEOUT_MS);
      const end = (c: Corners | null) => {
        clearTimeout(timer); abort.removeEventListener('abort', stop); worker.terminate(); resolve(c);
      };
      abort.addEventListener('abort', stop);
      worker.onmessage = ({ data }: MessageEvent<Corners | null>) => end(data);
      worker.onerror = stop;
      worker.postMessage(gray, [(gray.data as Uint8Array).buffer]);
    });
  }
}
