/**
 * Mehrere Specs laden alle Quelltexte auf einmal (`Promise.all` über tausend Dateien). Auf dem CI-Rechner brach das mit
 * „TypeError: Failed to fetch“ ab, je nach Lauf in einem anderen Spec. Deshalb stellen sich Abrufe der Testdateien
 * (`/base/…`) hier an: höchstens {@link PARALLEL} gleichzeitig. Alle anderen Abrufe gehen unverändert durch.
 *
 * Läuft beim Laden des Test-Bundles (oberste Ebene einer Spec-Datei); `spyOn(window, 'fetch')` ersetzt die Schlange
 * für die Dauer des Specs wie bisher das echte `fetch`.
 */
const PARALLEL = 32;

function queued(original: typeof fetch, parallel: number): typeof fetch {
  let active = 0;
  const waiting: (() => void)[] = [];
  return (input, init) => {
    if (typeof input !== 'string' || !input.startsWith('/base/')) return original.call(window, input, init);
    return new Promise<Response>((resolve, reject) => {
      const start = () => {
        active++;
        original.call(window, input, init).then(resolve, reject).finally(() => {
          active--;
          waiting.shift()?.();
        });
      };
      if (active < parallel) start();
      else waiting.push(start);
    });
  };
}

window.fetch = queued(window.fetch, PARALLEL);

describe('Schlange für das Laden der Testdateien', () => {
  it('lässt nur so viele Abrufe gleichzeitig laufen und führt alle aus', async () => {
    let active = 0;
    let max = 0;
    const slow = (async () => {
      max = Math.max(max, ++active);
      await new Promise(done => setTimeout(done));
      active--;
      return new Response('ok');
    }) as typeof fetch;
    const load = queued(slow, 3);
    const all = await Promise.all(Array.from({ length: 10 }, (_, i) => load(`/base/${i}`)));
    expect(all.length).toBe(10);
    expect(max).toBe(3);
  });

  it('gibt den Platz auch nach einem Fehlschlag wieder frei', async () => {
    let calls = 0;
    const load = queued((async () => {
      if (++calls === 1) throw new TypeError('weg');
      return new Response('ok');
    }) as typeof fetch, 1);
    const [first, second] = await Promise.allSettled([load('/base/a'), load('/base/b')]);
    expect(first.status).toBe('rejected');
    expect(second.status).toBe('fulfilled');
  });
});
