import { signal } from '@angular/core';

/**
 * Zugschreibweise der Anzeige (Einstellung im Profil): wie die Oberflächensprache („Sf3"), Figurensymbole („♘f3") oder
 * englisch („Nf3"). EIN Modul-Signal, das `localizeSan`/`localizeSanText` als Vorgabe lesen — Vorlagen und `computed`
 * folgen damit von selbst. Einziger Schreiber ist der `PreferencesService`. Eingabe und PGN lesen es nie.
 */
export type MoveNotation = 'language' | 'figurine' | 'english';

export const MOVE_NOTATIONS: readonly MoveNotation[] = ['language', 'figurine', 'english'];

export function isMoveNotation(value: unknown): value is MoveNotation {
  return (MOVE_NOTATIONS as readonly unknown[]).includes(value);
}

const state = signal<MoveNotation>('language');

export const sanNotation = state.asReadonly();

export function setSanNotation(value: MoveNotation): void { state.set(value); }

/** Für Vorleser (`aria-label`, Live-Bereiche): statt der Figurensymbole die Buchstaben der Sprache. */
export function spokenNotation(): MoveNotation {
  const n = state();
  return n === 'figurine' ? 'language' : n;
}

/** Nur dann brauchen Zugknöpfe ein eigenes `aria-label`. */
export function figurineNotation(): boolean { return state() === 'figurine'; }
