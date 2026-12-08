import { AfterSolve, staysAfterSolve } from './book-after-solve.util';

describe('staysAfterSolve', () => {
  const base: AfterSolve = { boardFullscreen: false, alternative: false, single: false, daily: false, trailingComment: false, restOpen: false };

  it('springt ohne Grund zum Stehenbleiben weiter', () => expect(staysAfterSolve(base)).toBeFalse());

  for (const key of ['alternative', 'trailingComment', 'restOpen'] as const)
    it(`${key}: bleibt stehen, im Brett-Vollbild nicht`, () => {
      expect(staysAfterSolve({ ...base, [key]: true })).toBeTrue();
      expect(staysAfterSolve({ ...base, [key]: true, boardFullscreen: true })).toBeFalse();
    });

  for (const key of ['single', 'daily'] as const)
    it(`${key}: bleibt auch im Brett-Vollbild stehen`, () =>
      expect(staysAfterSolve({ ...base, [key]: true, boardFullscreen: true })).toBeTrue());
});
