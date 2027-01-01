import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { AppNotification } from './in-app-notification.service';
import { isProdSite, surfaceOf } from './partner-site';

/**
 * Rendert den lokalisierten Text einer In-App-Benachrichtigung. Geteilt von Navbar-Glocke und
 * History-Seite, damit beide identisch formatieren. solved-Varianten (Challenge/Revenge) und der
 * Hol-/Wartezeit-Suffix beim fertigen Chessable-Import werden hier zentral behandelt; fehlende
 * Parameter (alte Benachrichtigungen) lassen den Suffix einfach weg.
 */
export function notificationText(translate: TranslateService, n: AppNotification): string {
  const data = n.data ?? {};
  let key = 'notifications.type.' + n.type;
  if (n.type === 'challenge_resolved' || n.type === 'revenge_performed')
    key += data['solved'] === 'true' ? '_solved' : '_failed';
  // E-Book-Upload ohne Anmeldung: der Server schickt einen leeren Namen.
  if (n.type === 'ebook_uploaded' && !data['username']) key += '_anonymous';
  // Ein einzelnes Turnier: „1 neue Turniere …“ liest sich falsch; der Server schickt die Zahl als Text.
  if (n.type === 'tournament_nearby_new' && String(data['count']) === '1') key += '_one';
  let text = translate.instant(key, data);
  if (n.type === 'chessable_import_completed' && data['fetchTime']) {
    text += ' · ' + translate.instant('notifications.chessableDuration', data);
  }
  // Formular-Einlesung: der Server schickt den Grund als Code, lesbar macht ihn erst die Sprache des Nutzers.
  if (n.type === 'scoresheet_failed') {
    text = translate.instant(key, { reason: translate.instant('scoresheet.error.' + (data['reason'] || 'failed')) });
  }
  return text;
}

/**
 * Grobe Kategorie einer Benachrichtigung — steuert den Filter auf der History-Seite.
 * Neue Typen dazu-mappen; `other` fängt alles ab, wofür (noch) keine Kategorie definiert ist.
 */
export type NotificationCategory = 'courses' | 'friends' | 'puzzles' | 'messages' | 'tournaments' | 'admin' | 'other';

/** Alle Kategorien in fester Anzeigereihenfolge (auch für stabile Chip-Reihenfolge in der UI). */
export const NOTIFICATION_CATEGORIES: NotificationCategory[] = [
  'courses', 'friends', 'puzzles', 'messages', 'tournaments', 'admin', 'other',
];

export function notificationCategory(type: string): NotificationCategory {
  switch (type) {
    case 'chessable_import_completed':
    case 'chessable_import_failed':
    case 'chessable_new_course':
    case 'chessable_token_added':
    case 'course_shared':
    case 'repertoire_shared':
    case 'worksheet_shared':
    case 'catalog_request_received':
    case 'catalog_request_approved':
    case 'catalog_request_declined':
    case 'calc_series_edition_released':
      return 'courses';
    case 'friend_request_received':
    case 'friend_request_accepted':
      return 'friends';
    case 'challenge_received':
    case 'challenge_resolved':
    case 'revenge_performed':
    case 'woodpecker_challenge_received':
    case 'woodpecker_challenge_accepted':
      return 'puzzles';
    case 'admin_message_received':
    case 'user_message_received':
      return 'messages';
    case 'tournament_new_round':
    case 'tournament_nearby_new':
    case 'tournament_changed':
    case 'tournament_cancelled':
      return 'tournaments';
    case 'new_user_registered':
    case 'league_batch_uploaded':
    case 'league_scan_awaiting':
    case 'ebook_uploaded':
      return 'admin';
    default:
      return 'other';
  }
}

/** Material-Icon je Benachrichtigungstyp (geteilt von Glocke + History-Seite). */
export function notificationIcon(n: AppNotification): string {
  switch (n.type) {
    case 'chessable_import_completed': return 'menu_book';
    case 'ebook_ready': return 'auto_stories';
    case 'chessable_import_failed': return 'error_outline';
    case 'friend_request_received': return 'person_add';
    case 'friend_request_accepted': return 'how_to_reg';
    case 'revenge_performed': return 'sports_kabaddi';
    case 'challenge_received': return 'sports_esports';
    case 'challenge_resolved': return 'emoji_events';
    case 'admin_message_received': return 'mail';
    case 'user_message_received': return 'mark_email_unread';
    case 'tournament_new_round': return 'emoji_events';
    case 'tournament_nearby_new': return 'event';
    case 'tournament_changed': return 'edit_calendar';
    case 'tournament_cancelled': return 'event_busy';
    case 'new_user_registered': return 'group_add';
    case 'league_batch_uploaded': return 'photo_library';
    case 'ebook_uploaded': return 'upload_file';
    case 'chessable_token_added': return 'vpn_key';
    case 'chessable_new_course': return 'library_add';
    case 'course_shared': return 'group_add';
    case 'woodpecker_challenge_received': return 'send';
    case 'woodpecker_challenge_accepted': return 'check_circle';
    case 'repertoire_shared':
    case 'worksheet_shared': return 'group_add';
    case 'catalog_request_received': return 'inbox';
    case 'catalog_request_approved': return 'check_circle';
    case 'catalog_request_declined': return 'block';
    case 'calc_series_edition_released': return 'event_available';
    case 'scoresheet_read': return 'document_scanner';
    case 'scoresheet_failed': return 'error_outline';
    case 'game_analysis_finished': return 'insights';
    case 'league_scan_awaiting': return 'pending_actions';
    default: return 'notifications';
  }
}

/**
 * Ziel einer Benachrichtigung öffnen: eine RookHub-Route über den Router, eine ABSOLUTE Adresse (0.904.0: das in LeagueHub
 * wartende Partieformular — eine andere Oberfläche, die der Router nicht kennt) per Seitenwechsel. Absolute Ziele kommen
 * nur vom Server (fester Konfigurationswert `App:LeagueHubBaseUrl`), nie aus Nutzereingaben.
 *
 * Nennt sie LeagueHub auf Prod (alte oder neue Adresse), zählt nur der Pfad: der Sprung (`handoff`) wählt die zur eigenen
 * Adresse passende und nimmt die Anmeldung mit — das Cookie der einen Domain gilt auf der anderen nicht.
 */
export function openNotificationLink(router: Router, link: string | null | undefined,
                                     handoff: { leagueHubUrl: string | null; jumpToLeagueHub(path: string): Promise<void> },
                                     assign: (url: string) => void = url => window.location.assign(url)): void {
  if (!link) return;
  if (!/^https?:\/\//i.test(link)) { void router.navigateByUrl(link); return; }
  let url: URL | null = null;
  try { url = new URL(link); } catch { /* unlesbar: dem Browser überlassen */ }
  if (url && isProdSite(url.origin) && surfaceOf(url.hostname) === 'leaguehub' && handoff.leagueHubUrl)
    void handoff.jumpToLeagueHub(url.pathname.slice(1) + url.search);
  else assign(link);
}
