import { DestroyRef, inject } from '@angular/core';
import { deviceStorage } from '@rh/core/account-view';
import { localStore } from '@rh/core/local-json-store';

/**
 * Ein anderer Tab hat `key` geschrieben: `merge` bekommt dessen Inhalt. Jeder Speicher haelt seinen Stand im Arbeitsspeicher
 * und schreibt ihn ganz zurueck — ohne das ueberschriebe ein schon offener Tab, was ein anderer eben dazubekommen hat (etwa
 * den von der alten Adresse geholten Spielstand). Waehrend „Als Nutzer ansehen" nicht: dort gehoert der Schluessel dem
 * eigenen Konto, nicht dem angesehenen. Nur im Injektionskontext (Feld/Konstruktor).
 */
export function onOtherTabWrite(key: string, merge: (stored: unknown) => void): void {
  const listener = (e: StorageEvent) => {
    if (e.key !== key || !e.newValue || deviceStorage() !== localStore()) return;
    let stored: unknown;
    try { stored = JSON.parse(e.newValue); } catch { return; }
    if (stored && typeof stored === 'object') merge(stored);
  };
  window.addEventListener('storage', listener);
  inject(DestroyRef).onDestroy(() => window.removeEventListener('storage', listener));
}
