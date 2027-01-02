import { signal } from '@angular/core';

const scores = signal(true);

/** Zählen gelöste Aufgaben gerade? Während einer Präsentation nur mit dem Schalter „Aufgaben werten“ ({@link PresentService}). */
export const presentScores = scores.asReadonly();
export function setPresentScores(on: boolean): void { scores.set(on); }
