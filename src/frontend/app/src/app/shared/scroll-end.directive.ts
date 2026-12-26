import { Directive, ElementRef, inject } from '@angular/core';

/** Heatmap, die breiter als ihre Karte ist, beim Erscheinen ans Ende stellen: dort steht die laufende Woche.
 *  Bei Schrift von rechts nach links liegt das Ende links, scrollLeft ist dort negativ. */
@Directive({ selector: '[appScrollEnd]' })
export class ScrollEndDirective {
  constructor() {
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    requestAnimationFrame(() => { el.scrollLeft = getComputedStyle(el).direction === 'rtl' ? -el.scrollWidth : el.scrollWidth; });
  }
}
