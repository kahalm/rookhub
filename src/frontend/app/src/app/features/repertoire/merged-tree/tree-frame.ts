import { DOCUMENT, DestroyRef, InjectionToken, Signal, effect, inject } from '@angular/core';
import { mediaSignal } from '../../../shared/layout/wide-media';

/** Handybreite: darunter bekommen Gesamtbaum und „Stellungen üben“ einen festen Rahmen. Als Token, damit Tests sie steuern. */
export const TREE_NARROW = new InjectionToken<Signal<boolean>>('TREE_NARROW', {
  providedIn: 'root',
  factory: () => mediaSignal('(max-width: 599.98px)'),
});

/** Solange sie am `body` hängt, ist die Seite genau fensterhoch (Regeln in `styles.scss`). */
export const TREE_FRAME = 'tree-frame-mode';

/** Hängt die Klasse an den `body`, solange `narrow` gilt und die Seite offen ist. Im Injektionskontext aufrufen. */
export function useTreeFrame(narrow: Signal<boolean>): void {
  const body = inject(DOCUMENT).body;
  effect(() => { body.classList.toggle(TREE_FRAME, narrow()); });
  inject(DestroyRef).onDestroy(() => body.classList.remove(TREE_FRAME));
}
