import { EndgameProgress } from './endgame-progress';
import { themeById } from './endgame-themes';

describe('EndgameProgress', () => {
  const clear = () => ['rookhub_endgames_0', 'rookhub_endgames_7'].forEach(k => localStorage.removeItem(k));
  beforeEach(clear);
  afterEach(clear);

  it('zählt gelöste Partien und behält den kleinsten Abstand', () => {
    const p = new EndgameProgress(undefined);
    expect(p.of('queen')).toEqual({ solved: 0, best: null });
    expect(p.recordMate('queen', 4, true)).toEqual({ saved: true, newBest: true });
    expect(p.recordMate('queen', 6, true)).toEqual({ saved: true, newBest: false });
    expect(p.recordMate('queen', 0, true).newBest).toBeTrue();
    expect(new EndgameProgress(undefined).of('queen')).toEqual({ solved: 3, best: 0 });
    expect(p.of('rook')).toEqual({ solved: 0, best: null });
  });

  it('mit zurückgenommenem Zug: gelöst, aber kein Bestwert', () => {
    const p = new EndgameProgress(undefined);
    expect(p.recordMate('rook', 0, false)).toEqual({ saved: true, newBest: false });
    expect(p.of('rook')).toEqual({ solved: 1, best: null });
  });

  it('trennt Konten und merkt sich „schwer“', () => {
    const p = new EndgameProgress(7);
    p.recordMate('queen', 1, true);
    p.setHard(true);
    expect(new EndgameProgress(7).hard).toBeTrue();
    expect(new EndgameProgress(7).of('queen').solved).toBe(1);
    expect(new EndgameProgress(undefined).hard).toBeFalse();
    expect(new EndgameProgress(undefined).of('queen').solved).toBe(0);
  });

  it('merkt sich die Etappe je Thema und fällt bei Unbekanntem auf die erste zurück', () => {
    const p = new EndgameProgress(undefined);
    const bn = themeById('bishop-knight')!;
    expect(p.stage(themeById('queen')!)).toBeNull();
    expect(p.stage(bn)).toBe('corner');
    p.setStage(bn, 'free');
    expect(p.stage(bn)).toBe('free');
    localStorage.setItem('rookhub_endgames_0', '{"stages":{"bishop-knight":"x"}}');
    expect(p.stage(bn)).toBe('corner');
  });

  it('verträgt kaputten Inhalt und meldet einen gescheiterten Schreibversuch', () => {
    localStorage.setItem('rookhub_endgames_0', '[1]');
    const p = new EndgameProgress(undefined);
    expect(p.of('queen')).toEqual({ solved: 0, best: null });
    localStorage.setItem('rookhub_endgames_0', '{"themes":{"queen":{"solved":-1,"best":"x"}}}');
    expect(p.of('queen')).toEqual({ solved: 0, best: null });
    spyOn(Storage.prototype, 'setItem').and.throwError('QuotaExceededError');
    expect(p.recordMate('queen', 0, true).saved).toBeFalse();
  });
});
