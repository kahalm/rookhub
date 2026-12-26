import { Injectable } from '@angular/core';
import { QueenRookTables, queenRookTables } from './endgame-queen-rook';
import { EndgameTables, Material, tablesFor } from './endgame-tables';

/** Tabellen der Themen: einmal je Seite berechnet, im Web Worker, danach im Speicher. Kein Netz, kein Server. */
@Injectable({ providedIn: 'root' })
export class EndgameTablesService {
  private readonly cache = new Map<Material | 'qr', Promise<unknown>>();

  load(material: Material): Promise<EndgameTables> { return this.once(material, () => tablesFor(material)); }
  /** Dame gegen Turm. */
  loadQueenRook(): Promise<QueenRookTables> { return this.once('qr', queenRookTables); }

  private once<T>(material: Material | 'qr', fallback: () => T): Promise<T> {
    let tables = this.cache.get(material) as Promise<T> | undefined;
    if (!tables) {
      tables = this.compute(material, fallback);
      this.cache.set(material, tables);
      tables.catch(() => this.cache.delete(material));   // „Erneut versuchen“ rechnet neu
    }
    return tables;
  }

  private async compute<T>(material: Material | 'qr', fallback: () => T): Promise<T> {
    const worker = this.createWorker();
    if (worker) {
      try {
        return await new Promise<T>((resolve, reject) => {
          worker.onmessage = ({ data }: MessageEvent<T>) => resolve(data);
          worker.onerror = e => reject(new Error(e.message));
          worker.postMessage(material);
        });
      } catch { /* Worker lädt nicht: unten im Hauptthread rechnen (rund eine Sekunde bei zwei Türmen) */ }
      finally { worker.terminate(); }
    }
    return fallback();
  }

  /** `null` = ohne Worker rechnen. */
  protected createWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    try { return new Worker(new URL('./endgame-tables.worker', import.meta.url), { type: 'module' }); } catch { return null; }
  }
}
