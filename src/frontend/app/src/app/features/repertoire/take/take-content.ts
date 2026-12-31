import { Injectable, inject } from '@angular/core';
import { Observable, forkJoin, from, switchMap } from 'rxjs';
import { exceedsSyncLimits, parsePgnTextWithSource } from '../../../shared/pgn-viewer/pgn-parser';
import { parsePgnTextParallel } from '../../../shared/pgn-viewer/pgn-parse-pool';
import { TrainColor, chapterColorsOf, mergeChapterColorsFromServer, storeRepertoireColor } from '../../../shared/repertoire/repertoire-color.util';
import { NO_DECISIONS } from '../decisions/repertoire-decisions';
import { isInfoLineGame } from '../repertoire-info-line.util';
import { RepertoireTrainingService } from '../repertoire-training.service';
import type { TakeContent } from './take-moves';

/** Linien, Farben und Entscheidungen eines Repertoires, frisch vom Server. */
@Injectable({ providedIn: 'root' })
export class TakeContentLoader {
  private readonly training = inject(RepertoireTrainingService);

  load(id: number): Observable<TakeContent> {
    return forkJoin({ pgn: this.training.getPgn(id), config: this.training.getConfig(id) }).pipe(switchMap(({ pgn, config }) => from((async () => {
      const parsed = exceedsSyncLimits(pgn) ? await parsePgnTextParallel(pgn) : parsePgnTextWithSource(pgn);
      storeRepertoireColor(id, config.repertoireColor);
      mergeChapterColorsFromServer(id, config.chapterColors);
      const lines = parsed.filter(p => !isInfoLineGame(p.raw)).map(p => p.game), colors = chapterColorsOf(id, lines);
      return { lines, colorOf: l => colors.get((l.headers['Black'] || '').trim()) ?? 'w' as TrainColor, decisions: config.decisions ?? NO_DECISIONS } satisfies TakeContent;
    })())));
  }
}
