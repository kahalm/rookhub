import { livenessHint, LIVENESS_AFTER_SECONDS } from './job-liveness.util';

describe('livenessHint', () => {
  it('ist leer, solange die Tiefe frisch ist', () => {
    expect(livenessHint({ topDepth: 14, topDepthSeconds: LIVENESS_AFTER_SECONDS - 1 }, 20)).toBeNull();
  });

  it('ist leer ohne Lauf oder ohne erste Zeile', () => {
    expect(livenessHint(null, 20)).toBeNull();
    expect(livenessHint({ topDepth: 0, topDepthSeconds: 600 }, 20)).toBeNull();
  });

  it('meldet die Tiefe, an der gerechnet wird, Minuten und Lebenszeichen (Prod-Auftrag 3823998)', () => {
    expect(livenessHint({ topDepth: 14, topDepthSeconds: 725, heartbeats: 48, signalAgeSeconds: 4 }, 20))
      .toEqual({ depth: 15, minutes: 12, signalSeconds: 4 });
  });

  it('geht nie über das Ziel und kommt ohne Lebenszeichen aus', () => {
    expect(livenessHint({ topDepth: 20, topDepthSeconds: 120 }, 20)).toEqual({ depth: 20, minutes: 2, signalSeconds: null });
  });
});
