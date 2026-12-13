import { DestroyRef, Signal, computed, inject, signal } from '@angular/core';
import { mediaSignal } from '../layout/wide-media';
import { isFullscreen, onFullscreenChange } from './fullscreen.util';

/** Läuft die GANZE Oberfläche im Vollbild (App-Vollbild, Host-Klasse `app-fullscreen`)? Im Injektionskontext aufrufen. */
export function appFullscreenSignal(): Signal<boolean> {
  const now = () => typeof document !== 'undefined' && isFullscreen(document.documentElement);
  const value = signal(now());
  // Ohne Injektionskontext (Komponente per `new` im Unit-Test) nur der Startwert, wie bei `mediaSignal`.
  let destroyRef: DestroyRef | null = null;
  try { destroyRef = inject(DestroyRef); } catch { /* kein Injektionskontext */ }
  if (destroyRef) destroyRef.onDestroy(onFullscreenChange(() => value.set(now())));
  return value.asReadonly();
}

/**
 * Brettseite einspaltig (Brett oben, alles Weitere darunter)? Unter 900 px immer, im App-Vollbild auch breiter, solange
 * das Fenster hochkant steht: am Boox Tab X C (960 × 1280) blieb das Brett neben der Seitenspalte bei 640 px, und die
 * untere Hälfte war leer (Nutzermeldung 2026-12-13). Gegenstück im Stil:
 * `@media (min-width: 900px) and (orientation: portrait)` + `:host-context(.app-fullscreen)`.
 */
export function singleColumnSignal(): Signal<boolean> {
  const narrow = mediaSignal('(max-width: 899.98px)');
  const portrait = mediaSignal('(orientation: portrait)');
  const appFs = appFullscreenSignal();
  return computed(() => narrow() || (portrait() && appFs()));
}
