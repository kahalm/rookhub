import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, firstValueFrom, forkJoin } from 'rxjs';
import { exceedsSyncLimits, parsePgnTextWithSource } from '../../../shared/pgn-viewer/pgn-parser';
import { parsePgnTextParallel } from '../../../shared/pgn-viewer/pgn-parse-pool';
import { TrainColor, chapterColorsOf, mergeChapterColorsFromServer, storeRepertoireColor } from '../../../shared/repertoire/repertoire-color.util';
import type { ParsedGame } from '../../../shared/pgn-viewer/pgn-parser';
import { DecisionScope, NO_DECISIONS, repertoireForks } from '../decisions/repertoire-decisions';
import { withoutChapters } from '../learn-chapters';
import { isInfoLineGame } from '../repertoire-info-line.util';
import { isStateDue } from '../repertoire-sr.util';
import { lineKeyOf, playableLines } from '../repertoire-trainer-queue.util';
import { userMoveCount } from '../repertoire-trainer.util';
import { LineStateDto, RepertoireTrainingService, SrConfigDto } from '../repertoire-training.service';
import { LEARNED_LEVEL, PlanGoal, PlanLine, dayOfIso, dayOfYmd } from './learning-plan';

export interface LearningGoal {
  id: number;
  /** Nur lesbare; leer, wenn die Freigabe weg ist. */
  repertoires: { id: number; name: string }[];
  startDay: string;
  dueDay: string | null;
  linesPerDay: number | null;
  weekdays: number;
}
export interface LearningGoalRequest {
  repertoireIds: number[];
  startDay: string;
  dueDay: string | null;
  linesPerDay: number | null;
  weekdays: number;
}

export function toPlanGoal(goal: Pick<LearningGoal, 'startDay' | 'dueDay' | 'linesPerDay' | 'weekdays'>): PlanGoal {
  return { start: dayOfYmd(goal.startDay), due: goal.dueDay ? dayOfYmd(goal.dueDay) : null, perDay: goal.linesPerDay, weekdays: goal.weekdays };
}

@Injectable({ providedIn: 'root' })
export class LearningGoalService {
  private readonly http = inject(HttpClient);
  private readonly training = inject(RepertoireTrainingService);

  list(): Observable<LearningGoal[]> { return this.http.get<LearningGoal[]>('/api/learning-goals'); }
  save(id: number | null, goal: LearningGoalRequest): Observable<LearningGoal> {
    return id === null ? this.http.post<LearningGoal>('/api/learning-goals', goal) : this.http.put<LearningGoal>(`/api/learning-goals/${id}`, goal);
  }
  remove(id: number): Observable<void> { return this.http.delete<void>(`/api/learning-goals/${id}`); }

  /** Die Linien, die der Trainer in diesem Repertoire zum Lernen anbietet, mit ihrem Stand. */
  async lines(repertoireId: number): Promise<PlanLine[]> {
    const { pgn, states, config } = await firstValueFrom(forkJoin({
      pgn: this.training.getPgn(repertoireId), states: this.training.getLineStates(repertoireId), config: this.training.getConfig(repertoireId),
    }));
    const parsed = exceedsSyncLimits(pgn) ? await parsePgnTextParallel(pgn) : parsePgnTextWithSource(pgn);
    storeRepertoireColor(repertoireId, config.repertoireColor);
    mergeChapterColorsFromServer(repertoireId, config.chapterColors);
    const games = parsed.filter(p => !isInfoLineGame(p.raw)).map(p => p.game), colors = chapterColorsOf(repertoireId, games);
    return planLines(games, line => colors.get((line.headers['Black'] || '').trim()) ?? 'w', states, config, Date.now());
  }
}

/** Ohne ausgelassene Kapitel, ruhende Alternativen, pausierte und doppelte Linien, wie im Trainer. */
export function planLines(games: ParsedGame[], colorOf: (line: ParsedGame) => TrainColor, states: readonly LineStateDto[],
  config: Pick<SrConfigDto, 'skippedChapters' | 'decisions'>, now: number): PlanLine[] {
  const decided = new DecisionScope(repertoireForks(games, colorOf), colorOf, config.decisions ?? NO_DECISIONS);
  const stateOf = new Map(states.map(s => [s.lineKey, s])), seen = new Set<string>(), result: PlanLine[] = [];
  for (const line of playableLines({ lines: withoutChapters(games, new Set(config.skippedChapters)), chapter: null, colorOf })) {
    const key = lineKeyOf(line), state = stateOf.get(key);
    if (seen.has(key) || state?.paused || decided.rests(line)) continue;
    seen.add(key);
    const learned = !!state?.inPool && state.level >= LEARNED_LEVEL;
    result.push({
      key, moves: userMoveCount(line, colorOf(line)), learned, learnedOn: learned ? dayOfIso(state!.learnedAt) : null,
      started: state?.inPool && state.level > 0 ? dayOfIso(state.startedAt) : null, due: isStateDue(state, now),
    });
  }
  return result;
}
