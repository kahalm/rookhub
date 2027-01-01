import { TranslateService } from '@ngx-translate/core';
import { AppNotification } from './in-app-notification.service';
import { Router } from '@angular/router';
import { notificationText, notificationIcon, notificationCategory, NOTIFICATION_CATEGORIES, openNotificationLink } from './notification-text';

/** Fake TranslateService: gibt den (aufgelösten) Key zurück, damit Tests die Key-Wahl prüfen können. */
function fakeTranslate(): TranslateService {
  return { instant: (key: string, _params?: object) => key } as unknown as TranslateService;
}

function notif(type: string, data: Record<string, string> | null = null): AppNotification {
  return { id: 1, type, data, link: null, createdAt: '2026-06-17T00:00:00Z', seen: false };
}

describe('notificationText', () => {
  const t = fakeTranslate();

  it('uses notifications.type.<type> for a generic notification', () => {
    expect(notificationText(t, notif('friend_request_received'))).toBe('notifications.type.friend_request_received');
  });

  it('appends _solved / _failed for challenge_resolved based on data.solved', () => {
    expect(notificationText(t, notif('challenge_resolved', { solved: 'true' })))
      .toBe('notifications.type.challenge_resolved_solved');
    expect(notificationText(t, notif('challenge_resolved', { solved: 'false' })))
      .toBe('notifications.type.challenge_resolved_failed');
  });

  it('appends _solved / _failed for revenge_performed; missing solved → _failed', () => {
    expect(notificationText(t, notif('revenge_performed', { solved: 'true' })))
      .toBe('notifications.type.revenge_performed_solved');
    expect(notificationText(t, notif('revenge_performed')))   // alte Benachrichtigung ohne solved
      .toBe('notifications.type.revenge_performed_failed');
  });

  it('ebook_uploaded: an empty username (upload without an account) picks the _anonymous text', () => {
    expect(notificationText(t, notif('ebook_uploaded', { title: 'Buch', username: 'leser' })))
      .toBe('notifications.type.ebook_uploaded');
    expect(notificationText(t, notif('ebook_uploaded', { title: 'Buch', username: '' })))
      .toBe('notifications.type.ebook_uploaded_anonymous');
  });

  it('tournament_nearby_new: a single tournament gets its own text', () => {
    expect(notificationText(t, notif('tournament_nearby_new', { count: '1' }))).toBe('notifications.type.tournament_nearby_new_one');
    expect(notificationText(t, notif('tournament_nearby_new', { count: '2' }))).toBe('notifications.type.tournament_nearby_new');
  });

  it('adds the chessable duration suffix only when fetchTime is present', () => {
    expect(notificationText(t, notif('chessable_import_completed', { fetchTime: '12' })))
      .toBe('notifications.type.chessable_import_completed · notifications.chessableDuration');
    expect(notificationText(t, notif('chessable_import_completed')))   // kein fetchTime → kein Suffix
      .toBe('notifications.type.chessable_import_completed');
  });

  it('scoresheet_failed: the reason code is translated into the user\'s language', () => {
    const seen: [string, object | undefined][] = [];
    const spy = { instant: (key: string, params?: object) => { seen.push([key, params]); return key === 'scoresheet.error.refused' ? 'abgelehnt' : key; } } as unknown as TranslateService;
    expect(notificationText(spy, notif('scoresheet_failed', { reason: 'refused' }))).toBe('notifications.type.scoresheet_failed');
    expect(seen).toContain(['notifications.type.scoresheet_failed', { reason: 'abgelehnt' }]);
    expect(notificationIcon(notif('scoresheet_read'))).toBe('document_scanner');
  });
});

describe('notificationIcon', () => {
  it('maps known types to their Material icon', () => {
    expect(notificationIcon(notif('chessable_import_completed'))).toBe('menu_book');
    expect(notificationIcon(notif('chessable_import_failed'))).toBe('error_outline');
    expect(notificationIcon(notif('friend_request_received'))).toBe('person_add');
    expect(notificationIcon(notif('challenge_resolved'))).toBe('emoji_events');
    expect(notificationIcon(notif('admin_message_received'))).toBe('mail');
    expect(notificationIcon(notif('user_message_received'))).toBe('mark_email_unread');
  });

  it('falls back to the generic bell icon for unknown types', () => {
    expect(notificationIcon(notif('something_new'))).toBe('notifications');
  });
});

describe('notificationCategory', () => {
  it('maps Chessable/import events to the courses bucket', () => {
    expect(notificationCategory('chessable_import_completed')).toBe('courses');
    expect(notificationCategory('chessable_import_failed')).toBe('courses');
    expect(notificationCategory('chessable_new_course')).toBe('courses');
    expect(notificationCategory('chessable_token_added')).toBe('courses');
    expect(notificationCategory('worksheet_shared')).toBe('courses');
  });

  it('maps friend events to the friends bucket', () => {
    expect(notificationCategory('friend_request_received')).toBe('friends');
    expect(notificationCategory('friend_request_accepted')).toBe('friends');
  });

  it('maps challenge & revenge events to the puzzles bucket', () => {
    expect(notificationCategory('challenge_received')).toBe('puzzles');
    expect(notificationCategory('challenge_resolved')).toBe('puzzles');
    expect(notificationCategory('revenge_performed')).toBe('puzzles');
  });

  it('maps admin-message and user-message events to the messages bucket', () => {
    expect(notificationCategory('admin_message_received')).toBe('messages');
    expect(notificationCategory('user_message_received')).toBe('messages');
  });

  it('maps tournament rounds to tournaments and new-user registration to admin', () => {
    expect(notificationCategory('tournament_new_round')).toBe('tournaments');
    expect(notificationCategory('new_user_registered')).toBe('admin');
    expect(notificationCategory('ebook_uploaded')).toBe('admin');
  });

  it('falls back to "other" for unknown types', () => {
    expect(notificationCategory('something_new')).toBe('other');
    expect(notificationCategory('')).toBe('other');
  });

  it('exposes categories in a stable display order', () => {
    expect(NOTIFICATION_CATEGORIES).toEqual(['courses', 'friends', 'puzzles', 'messages', 'tournaments', 'admin', 'other']);
  });
});


describe('Turnierverzeichnis-Benachrichtigungen', () => {
  it('ordnet alle drei Verzeichnis-Typen der Kategorie tournaments zu', () => {
    // Die Kategorie steuert auch die Push-Schalter — sie MUSS die Server-Seite
    // (PushNotificationService.CategoryOf) spiegeln, sonst landen die Meldungen
    // in einem Bereich, den der Nutzer gar nicht abonnieren kann.
    expect(notificationCategory('tournament_nearby_new')).toBe('tournaments');
    expect(notificationCategory('tournament_changed')).toBe('tournaments');
    expect(notificationCategory('tournament_cancelled')).toBe('tournaments');
  });

  it('gibt jedem Typ ein eigenes Icon', () => {
    expect(notificationIcon(notif('tournament_nearby_new'))).toBe('event');
    expect(notificationIcon(notif('tournament_changed'))).toBe('edit_calendar');
    expect(notificationIcon(notif('tournament_cancelled'))).toBe('event_busy');
  });

  it('rendert den Text ueber notifications.type.<typ>', () => {
    const t = fakeTranslate();
    expect(notificationText(t, notif('tournament_changed', { tournamentName: 'Open Braunau' })))
      .toBe('notifications.type.tournament_changed');
  });
});

describe('Glocke „Analyse fertig“ + „Formular wartet auf Freigabe“ (0.904.0)', () => {
  it('maps both new types to their icon and the analysis bell to its text key', () => {
    expect(notificationIcon(notif('game_analysis_finished'))).toBe('insights');
    expect(notificationIcon(notif('league_scan_awaiting'))).toBe('pending_actions');
    expect(notificationText(fakeTranslate(), notif('game_analysis_finished', { white: 'A', black: 'B' })))
      .toBe('notifications.type.game_analysis_finished');
    expect(notificationCategory('league_scan_awaiting')).toBe('admin');
  });

  it('opens a RookHub route via the router, an absolute LeagueHub address via a page change', () => {
    const urls: string[] = [];
    const router = { navigateByUrl: (u: string) => { urls.push('router:' + u); return Promise.resolve(true); } } as unknown as Router;
    const assign = (u: string) => urls.push('page:' + u);
    const none = { leagueHubUrl: null, jumpToLeagueHub: () => Promise.resolve() };
    openNotificationLink(router, '/games/5', none, assign);
    openNotificationLink(router, 'https://leaguehub.example/verein/formular/7', none, assign);
    openNotificationLink(router, null, none, assign);
    expect(urls).toEqual(['router:/games/5', 'page:https://leaguehub.example/verein/formular/7']);
  });

  it('LeagueHub auf Prod, alte wie neue Adresse: nur der Pfad zählt, der Sprung wählt die Adresse und nimmt die Anmeldung mit', () => {
    const jumps: string[] = [], pages: string[] = [];
    const router = {} as Router;
    const assign = (u: string) => pages.push(u);
    const handoff = { leagueHubUrl: 'https://leaguehub.oberschmid.homes' as string | null, jumpToLeagueHub: (p: string) => { jumps.push(p); return Promise.resolve(); } };
    for (const host of ['leaguehub.oberschmid.homes', 'league.rookhub.org'])
      openNotificationLink(router, `https://${host}/verein/formular/7?a=1`, handoff, assign);
    expect(jumps).toEqual(['verein/formular/7?a=1', 'verein/formular/7?a=1']);
    expect(pages).toEqual([]);

    const plain = ['https://leaguehub-dev.oberschmid.homes/verein', 'https://league.rookhub.org.evil.example/x', 'http://league.rookhub.org/x', 'https://kid.rookhub.org/'];
    for (const u of plain) openNotificationLink(router, u, handoff, assign);
    openNotificationLink(router, 'https://league.rookhub.org/x', { ...handoff, leagueHubUrl: null }, assign);
    expect(pages).toEqual([...plain, 'https://league.rookhub.org/x']);
    expect(jumps.length).toBe(2);
  });
});
