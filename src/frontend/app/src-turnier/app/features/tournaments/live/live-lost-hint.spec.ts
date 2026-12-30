import { fakeAsync, tick } from '@angular/core/testing';
import { LiveGame, LiveStreamEvent } from './live-boards.models';
import { LIVE_LOST_GRACE_MS } from './live-boards.util';
import { LiveLostHint } from './live-lost-hint';

describe('LiveLostHint', () => {
  const round = (id: string, state: 'live' | 'reconnecting' | 'finished'): LiveStreamEvent => ({ type: 'ext-state', round: id, state });

  const snapshot = (id: string, state: 'live' | 'reconnecting'): LiveStreamEvent =>
    ({ type: 'ext-snapshot', round: id, tourName: '', roundName: '', url: '', state, games: [] });
  const game = (id: string): LiveStreamEvent => ({ type: 'ext-game', round: id, game: {} as LiveGame });

  it('zeigt einen Abriss erst nach der Schonfrist; kurz weg merkt niemand', fakeAsync(() => {
    const h = new LiveLostHint();
    h.observe({ type: 'state', state: 'reconnecting' });
    tick(LIVE_LOST_GRACE_MS - 1);
    h.observe(snapshot('a', 'live'));
    tick(LIVE_LOST_GRACE_MS);
    expect(h.state()).toBeNull();
    h.observe({ type: 'state', state: 'reconnecting' });
    h.observe({ type: 'state', state: 'offline' });
    tick(LIVE_LOST_GRACE_MS);
    expect(h.state()).toBe('offline');
  }));

  it('jede Runde für sich: der Stand der einen hebt den Abriss der anderen nicht auf', fakeAsync(() => {
    const h = new LiveLostHint();
    h.observe(round('a', 'reconnecting'));
    h.observe(round('b', 'live'));
    tick(LIVE_LOST_GRACE_MS);
    expect(h.state()).toBe('reconnecting');
    h.observe(round('a', 'finished'));
    expect(h.state()).toBeNull();
  }));

  it('der Vollstand nennt den Zustand der Runde: abgerissen → Hinweis nach der Schonfrist, live → weg', fakeAsync(() => {
    const h = new LiveLostHint();
    h.observe(snapshot('a', 'reconnecting'));
    expect(h.state()).toBeNull();
    tick(LIVE_LOST_GRACE_MS);
    expect(h.state()).toBe('reconnecting');
    h.observe(snapshot('a', 'live'));
    expect(h.state()).toBeNull();
  }));

  it('ein einzelnes Brett ändert am Abriss der Runde nichts, weder in der Schonfrist noch danach', fakeAsync(() => {
    const h = new LiveLostHint();
    h.observe(round('a', 'reconnecting'));
    tick(LIVE_LOST_GRACE_MS - 1);
    h.observe(game('a'));
    tick(1);
    expect(h.state()).toBe('reconnecting');
    h.observe(game('a'));
    expect(h.state()).toBe('reconnecting');
    h.observe(round('a', 'live'));
    expect(h.state()).toBeNull();
  }));

  it('jedes Ereignis einer Runde belegt die eigene Verbindung', fakeAsync(() => {
    const events: LiveStreamEvent[] = [
      game('a'), snapshot('a', 'live'), { type: 'ext-state', round: 'a', state: 'connecting' }, { type: 'ext-error', round: 'a', code: 'x' },
    ];
    for (const e of events) {
      const h = new LiveLostHint();
      h.observe({ type: 'state', state: 'offline' });
      tick(LIVE_LOST_GRACE_MS);
      expect(h.state()).toBe('offline');
      h.observe(e);
      expect(h.state()).withContext(e.type).toBeNull();
    }
  }));

  it('reset nimmt den Hinweis und eine laufende Frist weg', fakeAsync(() => {
    const h = new LiveLostHint();
    h.observe({ type: 'state', state: 'offline' });
    h.reset();
    tick(LIVE_LOST_GRACE_MS);
    expect(h.state()).toBeNull();
  }));
});
