import { Injectable } from '@angular/core';
import { CourseLineContent } from '../course.types';

/** Ein Entwurf auf dem Weg in den Linien-Editor („In Kurs übernehmen“): im Speicher, einmal abzuholen. Neu laden verwirft ihn. */
@Injectable({ providedIn: 'root' })
export class LineDraftService {
  private draft: CourseLineContent | null = null;
  put(draft: CourseLineContent): void { this.draft = draft; }
  take(): CourseLineContent | null {
    const d = this.draft;
    this.draft = null;
    return d;
  }
}
