import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { PlanChapter, PlanChapters, PlanCompare, SavePlanRuleRequest, SavedPlanRule } from './plans.models';

/** Seite „Pläne“ eines Repertoires (docs/api/plaene.md). */
@Injectable({ providedIn: 'root' })
export class RepertoirePlansService {
  private readonly http = inject(HttpClient);

  chapters(repertoireId: number): Observable<PlanChapters> {
    return this.http.get<PlanChapters>(`/api/repertoires/${repertoireId}/plans/chapters`);
  }

  chapter(repertoireId: number, chapter: string, variations = false): Observable<PlanChapter> {
    return this.http.get<PlanChapter>(`/api/repertoires/${repertoireId}/plans`, { params: this.params(chapter, variations) });
  }

  /** Zwei bis vier eigene Züge (englische SAN) gegenübergestellt. */
  compare(repertoireId: number, chapter: string, moves: readonly string[], variations = false): Observable<PlanCompare> {
    return this.http.get<PlanCompare>(`/api/repertoires/${repertoireId}/plans/compare`,
      { params: { ...this.params(chapter, variations), moves: [...moves] } });
  }

  /** `variations` steht nur in der Anfrage, wenn Nebenvarianten mitzählen. */
  private params(chapter: string, variations: boolean): Record<string, string | boolean> {
    return variations ? { chapter, variations } : { chapter };
  }

  /** Festgehaltene Merkregeln des Kapitels, mit den Zahlen von heute. */
  savedRules(repertoireId: number, chapter: string, variations = false): Observable<SavedPlanRule[]> {
    return this.http.get<SavedPlanRule[]>(`/api/repertoires/${repertoireId}/plans/rules`, { params: this.params(chapter, variations) });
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
