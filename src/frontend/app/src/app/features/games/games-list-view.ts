import { Params } from '@angular/router';
import { readJson, sessionStore, writeJson } from '../../core/local-json-store';

/** Zuletzt gezeigte Ansicht der Partienliste (Lasche, „Nur meine Partien“), nur für diese Sitzung. */
export const GAMES_LIST_VIEW_KEY = 'rookhub_games_list_view';

/** Von der Liste bei jedem Wechsel der Adresse gemerkt; Vorgaben (Alle, aus) stehen nicht drin. */
export function rememberGamesListView(kind: string, mine: boolean): void {
  const store = sessionStore();
  if (store) writeJson(store, GAMES_LIST_VIEW_KEY, { ...(kind !== 'all' ? { kind } : {}), ...(mine ? { mine: 1 } : {}) });
}

/** Abfrage für die Wege zurück zu `/games`: dieselbe Lasche wie beim Verlassen, ohne gemerkte Ansicht leer. */
export function gamesListQuery(): Params {
  const store = sessionStore();
  const v = store ? readJson<{ kind?: unknown; mine?: unknown }>(store, GAMES_LIST_VIEW_KEY) : null;
  const q: Params = {};
  if (v?.kind === 'online' || v?.kind === 'otb') q['kind'] = v.kind;
  if (v?.mine === 1) q['mine'] = 1;
  return q;
}
