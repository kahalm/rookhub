import { Injectable } from '@angular/core';
import { CourseLineContent } from '../course.types';

/** Ein Entwurf auf dem Weg in den Linien-Editor („In Kurs übernehmen“): im Speicher, einmal abzuholen. Neu laden verwirft ihn. */
@Injectable({ providedIn: 'root' })
export class LineDraftService {
  private draft: CourseLineContent | null = null;
  /** Stelle im ersten Speichern: der Wechsel von `…/lines/new` auf `…/edit` baut den Editor neu auf. */
  private place: { lineId: number; ply: number; flipped: boolean | null } | null = null;
  keepPlace(lineId: number, ply: number, flipped: boolean | null): void { this.place = { lineId, ply, flipped }; }
  takePlace(lineId: number): { ply: number; flipped: boolean | null } | null {
    const p = this.place;
    this.place = null;
    return p?.lineId === lineId ? p : null;
  }
  put(draft: CourseLineContent): void { this.draft = draft; }
  take(): CourseLineContent | null {
    const d = this.draft;
    this.draft = null;
    return d;
  }
}
