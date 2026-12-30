import { ElementRef, Injector, afterNextRender } from '@angular/core';

/**
 * Vor einer Änderung aufrufen, die Knöpfe verschwinden lassen kann: Hatte einer von ihnen den Tastaturfokus, fiele der auf die Seite
 * zurück. Dann geht er auf die Lage in der Karte, nicht auf die Zug-Eingabe: Die öffnete am Handy die Bildschirmtastatur. Lag der
 * Fokus vorher schon auf der Seite, bleibt er dort.
 */
export function keepFocus(injector: Injector, status: () => ElementRef<HTMLElement> | undefined): void {
  const before = document.activeElement;
  if (!before || before === document.body) return;
  afterNextRender(() => {
    const active = document.activeElement;
    if (!before.isConnected && (!active || active === document.body)) status()?.nativeElement.focus({ preventScroll: true });
  }, { injector });
}
