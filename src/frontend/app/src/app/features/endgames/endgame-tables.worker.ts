/// <reference lib="webworker" />
import { queenRookTables } from './endgame-queen-rook';
import { EndgameTable, Material, tablesFor } from './endgame-tables';

const buffers = (...tables: Pick<EndgameTable, 'white' | 'black'>[]) => tables.flatMap(t => [t.white.buffer, t.black.buffer]) as ArrayBuffer[];

/** Rechnet die Tabellen eines Themas abseits des Hauptthreads (siehe endgame-tables.service.ts). */
addEventListener('message', ({ data }: MessageEvent<Material | 'qr'>) => {
  if (data === 'qr') {
    const t = queenRookTables();
    postMessage(t, buffers(t.q, t.r, t.qr));
    return;
  }
  const tables = tablesFor(data);
  postMessage(tables, buffers(...Object.values(tables) as EndgameTable[]));
});
