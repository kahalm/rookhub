import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { PlanChapter, PlanChapters, PlanCompare, PlanOrphan, PlanRule, SavePlanRuleRequest, SavedPlanRule } from './plans.models';
import { withReasons } from './plans.util';

/** Seite „Pläne“ eines Repertoires (docs/api/plaene.md). */
@Injectable({ providedIn: 'root' })
export class RepertoirePlansService {
  private readonly http = inject(HttpClient);

  chapters(repertoireId: number): Observable<PlanChapters> {
    return this.http.get<PlanChapters>(`/api/repertoires/${repertoireId}/plans/chapters`);
  }

  chapter(repertoireId: number, chapter: string, variations = false): Observable<PlanChapter> {
    return this.http.get<PlanChapter>(`/api/repertoires/${repertoireId}/plans`, { params: this.params(chapter, variations) })
      .pipe(map(withReasons));
  }

  /** Zwei bis vier eigene Züge (englische SAN) gegenübergestellt. */
  compare(repertoireId: number, chapter: string, moves: readonly string[], variations = false): Observable<PlanCompare> {
    return this.http.get<PlanCompare>(`/api/repertoires/${repertoireId}/plans/compare`,
      { params: { ...this.params(chapter, variations), moves: [...moves] } });
  }

  /** Eine Regel zu ihrer Kennung, auch mit mehreren Bedingungen zugleich. */
  rule(repertoireId: number, chapter: string, key: string, variations = false): Observable<PlanRule> {
    return this.http.get<PlanRule>(`/api/repertoires/${repertoireId}/plans/rule`, { params: { ...this.params(chapter, variations), key } });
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

  /** Regeln eines verschwundenen Kapitels in ein vorhandenes übernehmen. Antwort: was noch ohne Kapitel ist. */
  moveRules(repertoireId: number, from: string, to: string): Observable<PlanOrphan[]> {
    return this.http.post<PlanOrphan[]>(`/api/repertoires/${repertoireId}/plans/rules/move`, { from, to });
  }

  /** Alle Regeln eines verschwundenen Kapitels löschen. Antwort: was noch ohne Kapitel ist. */
  deleteOrphans(repertoireId: number, chapter: string): Observable<PlanOrphan[]> {
    return this.http.delete<PlanOrphan[]>(`/api/repertoires/${repertoireId}/plans/rules`, { params: { chapter } });
  }

  /** Löst eine festgehaltene Regel: sie ist danach wieder ein Vorschlag. */
  releaseRule(repertoireId: number, ruleId: number): Observable<void> {
    return this.http.delete<void>(`/api/repertoires/${repertoireId}/plans/rules/${ruleId}`);
  }
}
