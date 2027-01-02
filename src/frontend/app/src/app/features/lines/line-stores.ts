import { inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { apiErrorText } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { SnackbarService } from '../../core/snackbar.service';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import type { ReadingLine } from '../../shared/reading/reading.util';
import { LineStudyService } from '../analysis/line-study.service';
import { pathShown } from '../repertoire/shown-path';
import { LineStore } from './line-store';
import { LineStudyStore } from './line-study-store';

/** Ablage für Linien ohne eigenes Repertoire dahinter: mit Konto „Eigene Analyse“, sonst nur, solange die Linie offen ist. */
export function injectLineStores(cursor: ReadingCursor): (base: readonly ReadingLine[], title: string | null) => LineStore {
  const auth = inject(AuthService), api = inject(LineStudyService), snackbar = inject(SnackbarService), translate = inject(TranslateService);
  return (base, title) => auth.isLoggedIn && base[0]?.moves.length
    ? new LineStudyStore(base, title, api, () => pathShown(cursor), err => {
        // Verbindungsfehler stehen im Kopf der Zugliste, mit „erneut versuchen“; eine Ablehnung muss man lesen.
        const status = (err as { status?: number }).status ?? 0;
        if (status >= 400 && status < 500) snackbar.warn(apiErrorText(err, translate, 'analysis.lineStudy.saveFailed'));
      })
    : new LineStore(base);
}
