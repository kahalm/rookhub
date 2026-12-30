import { Chess } from 'chess.js';
import type { Api } from './api';

/**
 * Ein Engine-Provider für den E2E-Stack: spricht das echte Protokoll des eigenen Brokers (docs/api/eigener-engine-broker.md:
 * anmelden, POST /api/external-engine/work abholen, UCI-Zeilen hochladen), rechnet aber nicht — er meldet für jede Stellung
 * sofort irgendwelche legalen Züge mit runden Bewertungen auf der verlangten Tiefe. Das genügt für Seiten, die eine
 * fertig gerechnete Stellung brauchen (Punktepartie, Züge vergleichen, Partie-Analyse); über die Güte sagt er nichts.
 */
export async function startFakeEngine(api: Api, base: string): Promise<{ stop: () => Promise<void> }> {
  const { rawToken: token } = await api.post<{ rawToken: string }>('/api/profile/tokens', { name: 'e2e-engine', scope: 'engine', expiresInDays: 1 });
  const headers = { Authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  const providerSecret = 'e2e-provider-' + Math.random().toString(36).slice(2).padEnd(24, 'x');
  const reg = await fetch(base + '/api/external-engine', {
    method: 'POST', headers,
    body: JSON.stringify({ name: 'E2E-Engine', maxThreads: 1, maxHash: 16, variants: ['chess'], providerSecret }),
  });
  if (!reg.ok) throw new Error('Engine anmelden: HTTP ' + reg.status + ' ' + await reg.text());
  const engine = await reg.json() as { id: string };
  await api.put('/api/engine/background', { engineIds: [engine.id] });

  const abort = new AbortController();
  const loop = (async () => {
    while (!abort.signal.aborted) {
      try {
        const res = await fetch(base + '/api/external-engine/work', {
          method: 'POST', headers, body: JSON.stringify({ providerSecret }), signal: abort.signal,
        });
        if (res.status !== 200) { if (!res.ok) await new Promise(r => setTimeout(r, 500)); continue; }
        const job = await res.json() as { id: string; work: { initialFen: string; moves: string[]; multiPv: number; depth?: number } };
        await fetch(base + '/api/external-engine/work/' + job.id, {
          method: 'POST', headers: { 'content-type': 'text/plain' }, body: answer(job.work), signal: abort.signal,
        });
      } catch { if (!abort.signal.aborted) await new Promise(r => setTimeout(r, 500)); }
    }
  })();
  return {
    stop: async () => { abort.abort(); await loop; },
  };
}

/** Die Antwort auf einen Auftrag: je Linie ein legaler Zug, dann bestmove. */
function answer(work: { initialFen: string; moves: string[]; multiPv: number; depth?: number }): string {
  const chess = new Chess(work.initialFen);
  for (const m of work.moves) chess.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
  const moves = chess.moves({ verbose: true }).map(m => m.from + m.to + (m.promotion ?? ''));
  if (!moves.length) return 'bestmove (none)\n';
  const depth = work.depth ?? 20;
  const lines = moves.slice(0, work.multiPv).map((uci, i) =>
    'info depth ' + depth + ' seldepth ' + depth + ' multipv ' + (i + 1) + ' score cp ' + (30 - 10 * i) + ' nodes 1000 nps 1000 time 1000 pv ' + uci);
  return lines.join('\n') + '\nbestmove ' + moves[0] + '\n';
}
