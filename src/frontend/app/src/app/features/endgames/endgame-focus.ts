import { ElementRef, Injector, afterNextRender } from '@angular/core';

/**
 * Nach einem Knopfdruck, der den Knopf selbst verschwinden lässt, fiele der Tastaturfokus auf die Seite zurück. Dann geht er auf die
 * Lage in der Karte, nicht auf die Zug-Eingabe: Die öffnete am Handy die Bildschirmtastatur.
 */
export function keepFocus(injector: Injector, status: () => ElementRef<HTMLElement> | undefined): void {
  afterNextRender(() => {
    const active = document.activeElement;
    if (!active || active === document.body) status()?.nativeElement.focus({ preventScroll: true });
  }, { injector });
}
