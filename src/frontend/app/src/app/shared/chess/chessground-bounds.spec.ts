import { Chessground } from 'chessground';
import { Api } from 'chessground/api';
import { Key } from 'chessground/types';
import { refreshBoundsOnPointerDown } from './chessground-bounds';

/**
 * Analyse ohne Engine (2026-12-01): ein Klick auf eine Figur wählte sie nicht aus, man musste gut ein Feld höher
 * klicken. chessground merkt sich die Brettmaße; rutscht das Brett nach unten (Banner/Kopfzeile erscheint darüber),
 * ohne seine Größe zu ändern, rechnet es mit der alten Lage weiter.
 */
describe('refreshBoundsOnPointerDown', () => {
  let page: HTMLElement;
  let spacer: HTMLElement;
  let host: HTMLElement;
  let ground: Api;
  let unbind: (() => void) | undefined;

  beforeEach(() => {
    page = document.createElement('div');
    page.style.cssText = 'position:absolute;left:0;top:0;width:400px';
    spacer = document.createElement('div');
    spacer.style.height = '0px';
    host = document.createElement('div');
    host.style.cssText = 'width:400px;height:400px';
    page.append(spacer, host);
    document.body.appendChild(page);
    // trustAllEvents: chessground nimmt sonst nur echte (isTrusted) Nutzerereignisse an
    ground = Chessground(host, { movable: { free: true, color: 'white' }, animation: { enabled: false }, trustAllEvents: true });
    ground.redrawAll();
    ground.state.dom.bounds();          // gemerkt — wie nach dem ersten Zeichnen
  });

  afterEach(() => {
    unbind?.();
    unbind = undefined;
    ground.destroy();
    page.remove();
  });

  /** Mausklick (mousedown + mouseup) auf die Mitte des Feldes, an der es JETZT auf dem Bildschirm steht. */
  function clickSquare(key: Key): void {
    const r = host.querySelector('cg-board')!.getBoundingClientRect();
    const file = key.charCodeAt(0) - 97, rank = Number(key[1]) - 1;
    const x = r.left + (file + 0.5) * r.width / 8, y = r.top + (7 - rank + 0.5) * r.height / 8;
    const opts: MouseEventInit = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1 };
    host.querySelector('cg-board')!.dispatchEvent(new MouseEvent('mousedown', opts));
    document.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 }));
  }

  /** Inhalt über dem Brett wächst um ein Feld — Größe des Bretts unverändert, also kein ResizeObserver. */
  function shiftBoardDown(): void { spacer.style.height = '60px'; }

  it('Nachweis des Fehlers: ohne Neumessen trifft der Klick nach der Verschiebung das Feld darunter', () => {
    shiftBoardDown();
    clickSquare('e2');
    expect(ground.state.selected).toBe('e1');      // ein Feld zu tief
  });

  it('ohne Verschiebung trifft der Klick auch ohne Neumessen (Gegenprobe des Testaufbaus)', () => {
    clickSquare('e2');
    expect(ground.state.selected).toBe('e2');
  });

  it('misst vor dem Klick neu: die angeklickte Figur wird ausgewählt', () => {
    unbind = refreshBoundsOnPointerDown(host, () => ground);
    shiftBoardDown();
    clickSquare('e2');
    expect(ground.state.selected).toBe('e2');
  });

  it('gilt auch für Berührung (touchstart)', () => {
    unbind = refreshBoundsOnPointerDown(host, () => ground);
    const clear = spyOn(ground.state.dom.bounds, 'clear').and.callThrough();
    // auf der Hülle selbst (Ziel-Phase): chessgrounds eigener Lauscher auf cg-board braucht echte Touch-Punkte
    host.dispatchEvent(new Event('touchstart', { bubbles: true }));
    expect(clear).toHaveBeenCalled();
  });

  it('abgemeldet wird nicht mehr neu gemessen; ohne Brett passiert nichts', () => {
    unbind = refreshBoundsOnPointerDown(host, () => ground);
    unbind();
    unbind = undefined;
    const clear = spyOn(ground.state.dom.bounds, 'clear');
    host.querySelector('cg-board')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(clear).not.toHaveBeenCalled();

    const off = refreshBoundsOnPointerDown(host, () => undefined);
    expect(() => host.querySelector('cg-board')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))).not.toThrow();
    off();
  });
});
