import { eloDeltaText } from './elo-delta.util';

describe('eloDeltaText', () => {
  it('Vorzeichen: plus, echtes Minus, ±0', () => {
    expect([12, -8, 0].map(eloDeltaText)).toEqual(['+12', '−8', '±0']);
  });
});
