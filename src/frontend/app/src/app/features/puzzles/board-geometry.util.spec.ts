import { Key } from 'chessground/types';
import { keyAtPoint, squareLeftPct, squareTopPct, vizDragThresholdPx, VIZ_DRAG_MIN_PX } from './board-geometry.util';

describe('board-geometry.util', () => {
  const rect = { left: 0, top: 0, width: 800, height: 800, right: 800, bottom: 800, x: 0, y: 0 } as DOMRect;

  it('keyAtPoint: Feld je Blickrichtung, außerhalb null bzw. Randfeld mit Clamp', () => {
    expect(keyAtPoint(rect, 10, 790, 'white')).toBe('a1' as Key);
    expect(keyAtPoint(rect, 10, 790, 'black')).toBe('h8' as Key);
    expect(keyAtPoint(rect, 820, 10, 'white')).toBeNull();
    expect(keyAtPoint(rect, 820, 10, 'white', true)).toBe('h8' as Key);
    expect(keyAtPoint({ ...rect, width: 0 } as DOMRect, 10, 10, 'white')).toBeNull();
  });

  it('squareLeftPct/squareTopPct: Lage eines Feldes in Prozent', () => {
    expect(squareLeftPct('a1' as Key, 'white')).toBe(0);
    expect(squareTopPct('a1' as Key, 'white')).toBe(87.5);
    expect(squareLeftPct('a1' as Key, 'black')).toBe(87.5);
    expect(squareTopPct('a1' as Key, 'black')).toBe(0);
  });

  it('vizDragThresholdPx: an der Feldgröße skaliert, nie unter dem Minimum', () => {
    expect(vizDragThresholdPx(800)).toBeCloseTo(35, 5);
    expect(vizDragThresholdPx(40)).toBe(VIZ_DRAG_MIN_PX);
    expect(vizDragThresholdPx(0)).toBeCloseTo(28, 5);
  });
});
