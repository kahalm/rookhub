import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { PlanChapter, PlanChapters, SavePlanRuleRequest, SavedPlanRule } from './plans.models';

/** Seite „Pläne“ eines Repertoires (docs/api/plaene.md). */
@Injectable({ providedIn: 'root' })
export class RepertoirePlansService {
  private readonly http = inject(HttpClient);

  chapters(repertoireId: number): Observable<PlanChapters> {
    return this.http.get<PlanChapters>(`/api/repertoires/${repertoireId}/plans/chapters`);
  }

  chapter(repertoireId: number, chapter: string): Observable<PlanChapter> {
    return this.http.get<PlanChapter>(`/api/repertoires/${repertoireId}/plans`, { params: { chapter } });
  }

  /** Festgehaltene Merkregeln des Kapitels, mit den Zahlen von heute. */
  savedRules(repertoireId: number, chapter: string): Observable<SavedPlanRule[]> {
    return this.http.get<SavedPlanRule[]>(`/api/repertoires/${repertoireId}/plans/rules`, { params: { chapter } });
  }

  /** Übernehmen, umformulieren, Notiz, verwerfen: legt an oder ändert. */
  saveRule(repertoireId: number, request: SavePlanRuleRequest): Observable<SavedPlanRule> {
    return this.http.put<SavedPlanRule>(`/api/repertoires/${repertoireId}/plans/rules`, request);
  }

  /** Löst eine festgehaltene Regel: sie ist danach wieder ein Vorschlag. */
  releaseRule(repertoireId: number, ruleId: number): Observable<void> {
    return this.http.delete<void>(`/api/repertoires/${repertoireId}/plans/rules/${ruleId}`);
  }
}
