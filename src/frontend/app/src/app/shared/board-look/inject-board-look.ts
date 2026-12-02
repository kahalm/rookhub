import { Injector, inject } from '@angular/core';
import { BoardLook, PreferencesService } from '../../core/preferences.service';
import { DEFAULT_BOARD_THEME, DEFAULT_PIECE_SET } from './board-look';

const FALLBACK: BoardLook = { boardTheme: DEFAULT_BOARD_THEME, pieceSet: DEFAULT_PIECE_SET };

/**
 * Brett-Design + Figurensatz der Nutzer-Einstellung als Lesefunktion für Bretter (`app-chess-board`, Puzzle-/
 * Analysebrett …). Liest das Signal `PreferencesService.boardLook` — im Template aufgerufen, zeichnet das Brett nach
 * jeder Änderung neu (auch unter OnPush-Eltern).
 *
 * Der Dienst wird erst beim ersten Lesen geholt und ein Fehlschlag fällt auf brown/cburnett zurück: Bretter stecken in
 * sehr vielen Specs, die weder HttpClient noch Auth bereitstellen — ein Brett soll daran nie scheitern.
 * Muss im Injektionskontext aufgerufen werden (Feld-Initialisierer).
 */
export function injectBoardLook(): () => BoardLook {
  const injector = inject(Injector);
  let prefs: PreferencesService | null | undefined;
  return () => {
    if (prefs === undefined) {
      try { prefs = injector.get(PreferencesService, null); } catch { prefs = null; }
    }
    return prefs?.boardLook?.() ?? FALLBACK;
  };
}
