import { OVERLAY_DEFAULT_CONFIG } from '@angular/cdk/overlay';
import { turnierConfig } from './app.config';

/** Ohne den Provider ist ein Dialog über dem Brett-Vollbild zu sehen, aber nicht anklickbar („Zum Anfang“, 1.243.4). */
describe('turnierConfig: Overlays im Brett-Vollbild', () => {
  it('uses the fullscreen-safe overlays', () => {
    const flat = (list: unknown[]): unknown[] => list.flatMap(x => Array.isArray(x) ? flat(x)
      : x && typeof x === 'object' && 'ɵproviders' in x ? flat((x as { ɵproviders: unknown[] }).ɵproviders) : [x]);
    const cfg = flat(turnierConfig.providers).find(x => (x as { provide?: unknown })?.provide === OVERLAY_DEFAULT_CONFIG);
    expect((cfg as { useValue?: unknown } | undefined)?.useValue).toEqual({ usePopover: false });
  });
});
