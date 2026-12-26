import { Injectable } from '@angular/core';
import { EndgameTables, Material, tablesFor } from './endgame-tables';

/** Tabellen der Themen: einmal je Seite berechnet, im Web Worker, danach im Speicher. Kein Netz, kein Server. */
@Injectable({ providedIn: 'root' })
export class EndgameTablesService {
  private readonly cache = new Map<Material, Promise<EndgameTables>>();

  load(material: Material): Promise<EndgameTables> {
    let tables = this.cache.get(material);
    if (!tables) {
      tables = this.compute(material);
      this.cache.set(material, tables);
      tables.catch(() => this.cache.delete(material));   // „Erneut versuchen“ rechnet neu
    }
    return tables;
  }

  private async compute(material: Material): Promise<EndgameTables> {
    const worker = this.createWorker();
    if (worker) {
      try {
        return await new Promise<EndgameTables>((resolve, reject) => {
          worker.onmessage = ({ data }: MessageEvent<EndgameTables>) => resolve(data);
          worker.onerror = e => reject(new Error(e.message));
          worker.postMessage(material);
        });
      } catch { /* Worker lädt nicht: unten im Hauptthread rechnen (rund eine Sekunde bei zwei Türmen) */ }
      finally { worker.terminate(); }
    }
    return tablesFor(material);
  }

  /** `null` = ohne Worker rechnen. */
  protected createWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    try { return new Worker(new URL('./endgame-tables.worker', import.meta.url), { type: 'module' }); } catch { return null; }
  }
}
