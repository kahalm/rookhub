/// <reference lib="webworker" />
import { EndgameTable, Material, tablesFor } from './endgame-tables';

/** Rechnet die Tabellen eines Themas abseits des Hauptthreads (siehe endgame-tables.service.ts). */
addEventListener('message', ({ data }: MessageEvent<Material>) => {
  const tables = tablesFor(data);
  const buffers = Object.values(tables).flatMap((t: EndgameTable) => [t.white.buffer, t.black.buffer]) as ArrayBuffer[];
  postMessage(tables, buffers);
});
