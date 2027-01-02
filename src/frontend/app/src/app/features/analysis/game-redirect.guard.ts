import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';

const OWN_GAME = /^\/games\/\d+(?=$|[?#])/;
/** Jede Partieseite; die Vereinspartie ohne Teilen-Link braucht ein Konto. */
const ANY_GAME = /^\/(games\/\d+|c?g\/[\w-]+|s\/[\w-]+\/club-games\/\d+|club-games\/\d+)(?=$|[?#])/;

/**
 * Alte Adressen des Analysebretts zu einer Partie führen auf ihre Partieseite: dort lässt sich jetzt mit und ohne Bewertungen
 * arbeiten. `?game=<Partieseite>` war „Ohne Engine“; `?from=/games/5` ohne Stellung und ohne übergebenes PGN ist ein
 * Lesezeichen, das sonst ein leeres Brett zeigte. „In Analyse öffnen“ (mit PGN) bleibt, wie es ist; ebenso die Vereinspartie
 * ohne Konto, die mit ihrem PGN kommt (öffentlicher Saisonbericht).
 */
export const gameRedirectGuard: CanActivateFn = route => {
  const router = inject(Router), q = route.queryParamMap;
  const game = ANY_GAME.exec(q.get('game') ?? '')?.[0];
  if (game && (!/^\/(club-)?games/.test(game) || inject(AuthService).isLoggedIn || !q.has('pgn')))
    return router.createUrlTree([game], { queryParams: q.get('blind') === '1' ? { blind: 1 } : {} });
  const from = OWN_GAME.exec(q.get('from') ?? '')?.[0];
  if (!from || ['pgn', 'fen', 'moves', 'history', 'live'].some(k => q.has(k))) return true;
  const nav = router.currentNavigation();
  // Beim ersten Laden und bei „Zurück“ steht der Zustand im Verlauf des Browsers, sonst an der Navigation.
  const state = nav?.extras.state ?? (!router.navigated || nav?.trigger === 'popstate' ? history.state : null);
  return state?.pgn ? true : router.createUrlTree([from]);
};
