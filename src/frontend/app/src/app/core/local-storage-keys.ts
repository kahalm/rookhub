/**
 * Einordnung jedes Browser-Speicher-Schlüssels der Oberflächen (RookHub, KidHub, LeagueHub, ClubHub, Turnierseite) —
 * Codereview F1-010: Was gehört dem angemeldeten Konto und muss beim Abmelden vom Gerät, was ist eine Vorliebe des
 * GERÄTS und bleibt? Vorher eine Handliste in `OfflineService`, an der neue Schlüssel vorbeiliefen (Dashboard-Snapshot,
 * Discord-Vormerkung, Punktepartie-Id, KidHub-Endlos-Stand F7-013).
 *
 * `local-storage-keys.spec.ts` sucht in den Quelltexten aller Projekte jedes Literal mit einem Speicher-Präfix
 * (`rookhub_`, `rh.`, `rh-kids-`, `lh-`, `leaguehub`, `public_fav_`) und wird rot, wenn es hier keine Einordnung hat.
 * Neuer Schlüssel ⇒ hier eine Zeile, `user` wird beim Abmelden geräumt (`OfflineService.clearOnLogout`).
 *
 * Reine Daten, ohne Angular.
 */
import { ANON_PUZZLE_SESSION_KEY } from './anon-session';

/** Wohin ein Schlüssel gehört. */
export type StorageKeyClass =
  /** Gehört dem Konto (oder verrät, was es getan hat) — beim Abmelden vom Gerät räumen. */
  | 'user'
  /** Vorliebe des Geräts (Sprache, Brett, Design, Ansicht …) — bleibt beim Abmelden. */
  | 'device'
  /** Die Sitzung selbst (`SessionStore`/`AuthService` räumen sie gezielt). */
  | 'auth'
  /** Offline-Schreib-Warteschlange: konto-gestempelt, geht nur unter demselben Konto hinaus — bleibt bewusst. */
  | 'queue'
  /** Liegt im sessionStorage (nur dieser Tab, endet mit ihm) — nicht im localStorage. */
  | 'session'
  /** Kein Speicherschlüssel (CSS-Klasse, Dateiname, Oberflächen-Kennung) — trägt nur das Präfix. */
  | 'none';

export interface StorageKeyEntry {
  /** Schlüssel oder — mit `prefix` — Anfang einer Schlüsselfamilie (`rookhub_book_offline_<datei>`). */
  key: string;
  prefix?: boolean;
  cls: StorageKeyClass;
  /** Warum so eingeordnet (kurz). */
  why: string;
}

const u = (key: string, why: string, prefix = false): StorageKeyEntry => ({ key, prefix, cls: 'user', why });
const d = (key: string, why: string, prefix = false): StorageKeyEntry => ({ key, prefix, cls: 'device', why });

export const STORAGE_KEYS: readonly StorageKeyEntry[] = [
  // --- Konto/Sitzung -------------------------------------------------------------------------------------------------
  { key: 'rookhub_user', cls: 'auth', why: 'Sitzung (Token, Rechte) — AuthService.logout' },
  { key: 'rookhub_admin_user', cls: 'auth', why: 'Admin-Sicherung beim Einsteigen — SessionStore.clearLocalTraces' },
  { key: 'rookhub_session_end_pending', cls: 'auth', why: 'Merker „geteilte Anmeldung noch beenden“ (F1-004) — muss das Abmelden überleben' },
  { key: 'rookhub_view:', prefix: true, cls: 'auth', why: 'eigener Bereich des angesehenen Kontos (account-view.ts) — fällt mit dem Ende der Ansicht weg' },
  { key: 'rookhub_moved_from', cls: 'auth', why: 'Anmeldung kam mit dem Umzug von dieser alten Adresse — nach dem Abmelden der Hinweis, dass sie dort weiter besteht (HandoffService)' },
  { key: 'rookhub_offline_queue', cls: 'queue', why: 'gemerkte Lösungen, konto-gestempelt' },
  { key: 'rookhub_calc_unload_', prefix: true, cls: 'queue', why: 'beim Verlassen nicht mehr bestätigte Kalkulations-Bäume, Konto-Id im Schlüssel' },

  { key: 'rh-kids-unsynced-v1', cls: 'queue', why: 'KidHub: Fortschritt, der beim Abmelden noch nicht im Konto lag, je Konto-Id — geht nur unter diesem Konto hinauf' },
  { key: 'rh-kids-held-v1', cls: 'queue', why: 'KidHub: ohne Konto Gespieltes, das schon auf die neue Adresse mitging, solange ein Konto angemeldet ist — wartet auf „Gehören die Sterne dir?“' },
  { key: 'rh-kids-handed-v1', cls: 'queue', why: 'KidHub, alte Adresse: der Stand ohne Konto ging schon einmal auf die neue Adresse mit' },
  { key: 'rh-kids-moved-v1', cls: 'queue', why: 'KidHub, neue Adresse: mitgebrachter Stand liegt ohne Konto hier (guest) oder ging in ein Konto (account)' },

  // --- Offline-Caches (OfflineService.cacheKeys) ----------------------------------------------------------------------
  u('rookhub_puzzle_offline_pool', 'Offline-Puzzles des Kontos'),
  u('rookhub_book_offline_', 'heruntergeladene Kurse', true),
  u('rookhub_book_idmap', 'Index der heruntergeladenen Kurse'),
  u('rookhub_book_lang_', 'Sprache der Kurskopien', true),
  u('rookhub_book_complete_', 'Vollständig-Marker der Kurskopien', true),
  u('rookhub_daily_offline', 'Tagespuzzle-Cache'),
  u('rookhub_repertoire_offline_', 'heruntergeladene Repertoires; ihre PGN in IndexedDB räumt OfflineService mit', true),
  u('rookhub_offline_mode', 'Schalter „Offline-Modus“ der Repertoires — ohne die Kopien des Kontos wäre die Liste leer'),
  u('rookhub_courses_cache', 'letzte Kursliste'),

  // --- Nutzer-Spuren (früher OfflineService.LocalTracePrefixes) ---------------------------------------------------
  u('rookhub_endless_', 'Endlos: Konfiguration, Historie, Highscore, laufender Lauf (würde ins nächste Konto übertragen)', true),
  u('rookhub_calc_local_', 'Analysebäume/Bewertungen der Kalkulation (nur Gäste) — beim Anmelden ins Konto übernommen', true),
  u('rookhub_calc_timer_', 'Kapitel-Uhr der Kalkulation je Kurs — angemeldet seit 1.020.1 auch im Konto', true),
  u('rookhub_calc_note_off_', 'weggeklickter Kalkulations-Hinweis je Kurs', true),
  u('rookhub_course_local_solved_', 'lokal gelöste Kurs-Linien (nur Gäste) — beim Anmelden ins Konto übernommen', true),
  u('rookhub_course_lang', 'Sprachwahl je Kurs (verrät die Kurse) — Angemeldete bekommen sie nach dem Login aus dem Profil zurück', true),
  u('rookhub_menu_keys', 'Menü-Sichtbarkeit des Kontos'),
  u(ANON_PUZZLE_SESSION_KEY, 'anonyme Puzzle-Sitzung (Besitzer anonymer Stände)'),
  u('rookhub_guess_session', 'anonyme Punktepartie-Sitzung'),
  u('rookhub_dashboard_cache_', 'Dashboard-Snapshot je Konto: Turniere samt Ort/Termin, Kurse, Elo', true),
  u('rookhub_discord_link', 'Discord-Vormerkung (Altbestand im localStorage)'),
  u('rh.turnier.', 'Turnierseite: Kalender-Filter samt Ort/Koordinaten (Server: view-state), Verlaufs-Reiter (Profil: uiPrefs)', true),
  u('rookhub_ui_prefs_sync', 'Abgleich-Abbild der Anzeige-Vorlieben (trägt Werte konto-gebundener Schlüssel; ui-prefs-sync.ts)'),

  // --- neu eingeordnet (F1-010 / F7-013, 2026-10-26) ----------------------------------------------------------------
  u('rookhub_daily_elapsed', 'laufende Lösezeit des Tagespuzzles (fremde Wertung)'),
  u('rookhub_solve_elapsed', 'laufende Lösezeit je Puzzle'),
  u('rookhub_woodpecker_slips', 'verziehene Mausrutscher je Woodpecker-Aufgabe'),
  u('rookhub_rep_train_chaptercolor_', 'Kapitelfarben je Repertoire-Id (verrät die Repertoires) — seit 1.020.2 im Konto, kommen zurück', true),
  u('rookhub_rep_color_', 'Farbe je Repertoire-Id (verrät die Repertoires) — kommt vom Server zurück', true),
  u('rh.ebooks.calc.', 'Kalkulations-Stand je E-Book-Diagramm', true),
  u('lh-club', 'LeagueHub: gewählter Verein des Kontos — kommt nach dem Login aus dem Profil (uiPrefs) zurück'),
  u('lh-training-lines', 'gewähltes Trainings-Repertoire des Kontos — kommt nach dem Login aus dem Profil (uiPrefs) zurück'),
  u('lh-claim-keys', 'LeagueHub: Schlüssel anonymer Uploads zum Übernehmen ins Konto'),
  u('lh-anon-scans', 'LeagueHub: Schlüssel anonymer Formular-Uploads je Teilen-Link'),
  u('lh-anon-drafts', 'LeagueHub: Schlüssel anonymer Partielisten je Teilen-Link'),
  u('rh-kids-progress-v1', 'KidHub: Stufen/Kurse (KidsProgressSync räumt ihn mit)'),
  u('rh-kids-endless-v1', 'KidHub: Endlos-Läufe und Rekord (F7-013) — seit 1.020.0 im Konto, kommen nach dem Login zurück'),
  u('rh-kids-stars-v1', 'KidHub: geschaffte Stufen der Sternenjagd — seit 1.020.0 im Konto'),

  // --- Gerätevorlieben ----------------------------------------------------------------------------------------------
  d('rookhub_lang', 'Sprache'),
  d('rookhub_theme', 'Design'),
  d('rookhub_theme_mode', 'Hell/Dunkel'),
  d('rookhub_app_theme', 'Farbschema'),
  d('rookhub_board_theme', 'Brett'),
  d('rookhub_piece_set', 'Figurensatz'),
  d('rookhub_move_notation', 'Zugschreibweise'),
  d('rookhub_shortcuts', 'selbst gewählte Tasten'),
  d('rookhub_board_view', 'Ansicht anpassen: Vorgaben der Brettseiten'),
  d('rookhub_room_tab', 'Analyseraum: offener Reiter'),
  d('rookhub_course_tab', 'Kurslinie: offener Reiter'),
  d('rookhub_line_tab', 'Repertoire-Linie: offener Reiter'),
  d('rookhub_trainer_tab', 'Repertoire-Training: offener Reiter'),
  d('rookhub_present_show', 'Präsentation: was das Publikum sieht'),
  { key: 'rookhub_present', cls: 'session', why: 'laufende Präsentation dieses Reiters' },
  d('rookhub_ui_scale', 'Größe der Oberfläche'),
  d('rookhub_eink', 'E-Ink-Modus'),
  d('rookhub_worksheet_solve_look', 'Geteiltes Aufgabenblatt /w/: Brett farbig oder wie gedruckt (1.135.0)'),
  d('rookhub_landing_lang_hint', 'Sprachhinweis der öffentlichen Seiten gewählt/geschlossen (1.097.0)'),
  d('rookhub_courses_hint_off_', 'Kursliste: Hinweis „So kommen deine Kurse hierher“ ausgeblendet, je Konto-Id', true),
  d('rookhub_prefs_owner', 'Konto-Id, der die mit dem Profil abgeglichenen Vorgaben gehören (account-view.ts)'),
  d('rookhub_visualization', 'Visualisierung'),
  d('rookhub_solve_modes', 'Spielweise je Puzzle-Bereich (Anzeige-Vorliebe wie das Brett, verrät nichts über das Konto; seit 1.015.1 auch im Profil)'),
  d('rookhub_viz_arrow', 'Pfeile'),
  d('rookhub_en_passant_forced', 'En-passant-Einstellung'),
  d('rookhub_offpath_warn_moves', 'Warnung abseits der Linie'),
  d('rookhub_puzzle_config', 'Puzzle-Einstellungen'),
  d('rookhub_book_puzzle_config', 'Kurs-Einstellungen'),
  d('rookhub_puzzle_settings_open', 'Einstellungen auf-/zugeklappt'),
  d('rookhub_offline_settings', 'Wie viel offline vorladen'),
  d('rookhub_dashboard_layout_v2', 'Kachel-Anordnung des Dashboards'),
  d('rookhub_notifications_hidden_categories', 'ausgeblendete Benachrichtigungs-Arten'),
  d('rookhub_analysis_', 'Analyse: Engine, Tiefe, Linien, Vergleich, Maia, Explorer offen', true),
  d('rookhub_explorer_settings', 'Eröffnungs-Explorer'),
  d('rookhub_live_eval', 'Live-Bretter der Turnierseite: Engine-Balken an/aus (Standard an, je Gerät, nicht in der geteilten Ansicht)'),
  d('rookhub_live_vibrate', 'Live-Bretter: Vibration bei Ergebnis/Bewertungssprung an/aus (je Gerät)'),
  d('rookhub_live_flash', 'Live-Bretter: Aufblitzen (Karte bzw. Tab-Titel/Favicon) bei Ergebnis/Bewertungssprung an/aus (je Gerät)'),
  d('rookhub_live_notify', 'Live-Bretter: Systembenachrichtigung bei Ergebnis/Bewertungssprung an/aus (je Gerät, nur mit Erlaubnis)'),
  d('rookhub_live_best', 'Live-Bretter: „Besten Zug zeigen“ an/aus (Standard an, je Gerät, nicht in der geteilten Ansicht)'),
  d('rookhub_live_fs', 'Live-Bretter im Vollbild: Browser-Engine an/aus und Zahl der Linien (je Gerät)'),
  d('rookhub_live_engines', 'Live-Bretter: feste Engine je Partie bzw. verfolgtem Spieler (Kennung + Name der Engine, höchstens 60; je Gerät, nicht in der geteilten Ansicht)'),
  d('rookhub_live_main', 'Live-Bretter: „Großes Brett“ an/aus und zuletzt gewähltes Hauptbrett (je Gerät)'),
  d('rookhub_live_view_keys', 'Live-Bretter: Bearbeitungsschlüssel selbst geteilter Ansichten (Gäste ändern ihre Ansicht weiter)'),
  d('rookhub_game_', 'Partie-Rückblick: Pfeil, Symbole, Linien, Engine-Ansicht', true),
  { key: 'rookhub_endgames_', prefix: true, cls: 'queue', why: 'Endspieltrainer: Fortschritt und Einstellungen je Konto-Id (0 = ohne Konto); trägt, was noch nicht im Konto steht' },
  d('rookhub_guess_accept', 'Punktepartie: angenommene Züge'),
  d('rookhub_guess_comment_lang', 'Punktepartie: Kommentarsprache'),
  d('rookhub_guess_list_filter', 'Punktepartien: Filter'),
  d('rookhub_position_reps_', 'Stellungssuche: Modus und Ähnlichkeit', true),
  d('rookhub_position_games_source', 'Stellungssuche „In welchen Partien?“: gewählte Quelle'),
  d('rookhub_rep_train_freq_order', 'Repertoire-Training: früherer Schalter „Häufigste zuerst“ (seit 0.996.0 nur noch gelesen)'),
  d('rookhub_rep_train_show_comments', 'Repertoire-Training: Kommentare während des Spiels zeigen'),
  d('rookhub_rep_train_learn', 'Repertoire-Training: Portionen und Wiederholungen beim Lernen'),
  d('rookhub_rep_train_ties', 'Repertoire-Training: gleich weit trainierte Linien mischen oder in Repertoire-Reihenfolge'),
  d('rookhub_rep_train_learn_order', 'Repertoire-Training: Reihenfolge beim Lernen wie beim Abfragen oder wie im Repertoire'),
  d('rookhub_rep_train_ask', 'Repertoire-Training: ganze Linie abfragen oder nur die fällige Stellung'),
  d('rookhub_rep_train_review_engine', 'Repertoire-Training: Engine in der Nachbetrachtung an/aus'),
  d('rookhub_deviation_threshold', 'Abweichungs-Trainer: Schwelle „gut“ in Zentibauern'),
  d('rookhub_scoresheet_', 'Formular-Upload: Sprache und Seite', true),
  d('rookhub_apk_seen_version', 'zuletzt gesehene App-Version'),
  d('rookhub_moved_dismissed_at', 'Umzugshinweis der alten Adresse: wann weggeklickt'),
  d('rookhub_sw_recovery_reload', 'Service-Worker-Wiederanlauf (technisch)'),
  d('rh.ebooks.', 'E-Book-Leser: Breite, Schrift, Layout, Lösestil, Weiter', true),
  d('rh.reading.commentsInText', 'Leseansicht: Kommentare im Text statt neben dem Brett'),
  u('rh.repertoire.listView', 'Repertoire-Übersicht: Sortierung, Filter und ausgeblendete Repertoires'),
  d('rh.repertoire.linesBoard', 'Linienliste: Brett am Handy zeigen'),
  d('rh.repertoire.treeArrows', 'Baum-Pfeile'),
  d('rh.repertoire.treeSort', 'Gesamtbaum: Reihenfolge der Züge'),
  d('rh.repertoire.treeDatabaseMoves', 'Gesamtbaum: Datenbankzüge zeigen'),
  d('rh.repertoire.treeResults', 'Gesamtbaum: Siege und Remis neben den Zügen zeigen'),
  d('rh.repertoire.treeTrend', 'Gesamtbaum: Trend neben den Zügen zeigen'),
  d('rh.repertoire.treeEvaluation', 'Gesamtbaum: Engine-Bewertung an den Zügen zeigen'),
  d('rh.repertoire.treeEngine', 'Gesamtbaum und Leseansicht: Engine zeigen'),
  d('rh.repertoire.treeComments', 'Gesamtbaum: Kommentare neben dem Brett zeigen'),
  d('rh.repertoire.treeCommentPlaces', 'Gesamtbaum: Herkunft der Kommentare aufgeklappt'),
  d('rh.board.layout', 'Aufteilung von Brett, Kommentar, Engine und Zügen'),
  d('rh.board.infoHeight.comment', 'Neben dem Brett: gezogene Höhe des Kommentars'),
  d('rh.board.infoHeight.engine', 'Neben dem Brett: gezogene Höhe von Kommentar und Engine'),
  d('rh.repertoire.plansLevel', 'Pläne: Regler „mehr / weniger Vorschläge“'),
  d('rh.repertoire.treeTrainMode', 'Gesamtbaum: zuletzt benutzte Trainingsart'),
  d('rh.adminEngines.machines', 'Admin „Engines“: auf-/zugeklappte Maschinen je Betrachter'),
  d('rh-kids-stars-free', 'KidHub: Figur und Zahl im freien Spiel'),
  d('lh-auto-my-games', 'LeagueHub: eigene Partien automatisch'),
  d('lh-overview-newest-first', 'LeagueHub: Vereinsübersicht „Neueste zuerst“'),
  d('lh-overview-collapsed', 'LeagueHub: Vereinsübersicht zugeklappte Ligen'),
  d('lh-all-leagues', 'LeagueHub: alle Ligen zeigen'),
  d('lh-scan-engine', 'Formular-Werkbank: Engine'),
  d('lh-tree-filter', 'Spielerkarte: Baum-Filter'),
  d('lh-training-lines-take', 'Spielerkarte: Anzahl der Trainingslinien'),
  d('leaguehub', 'LeagueHub: gewählte Liga/Mannschaft (auch Oberflächen-Kennung)'),
  d('public_fav_', 'Turnierseite ohne Anmeldung: Favoriten/Filter je Turnier (nur abgemeldet benutzt)', true),

  // --- sessionStorage -----------------------------------------------------------------------------------------------
  { key: 'rookhub_last_solved_', prefix: true, cls: 'session', why: 'zuletzt gelöstes Puzzle je Modus' },
  { key: 'rookhub_weekly_mode_', prefix: true, cls: 'session', why: 'Wochenpost: Modus je Post' },
  { key: 'leaguehub-round', cls: 'session', why: 'LeagueHub: gewählte Runde' },
  { key: 'lh-share-revokes', cls: 'session', why: 'LeagueHub: Teilen-Links des Kontos, deren Widerruf noch offen ist (samt Schlüssel) — beim Abmelden geräumt (OfflineService.SessionTraceKeys)' },
  { key: 'rh-kids-move-ask', cls: 'session', why: 'KidHub: Zufallswert und Seite, solange die neue Adresse den Spielstand von der alten holt (KidsMoveService)' },
  { key: 'rookhub_practice_puzzles', cls: 'session', why: 'Endless „Fehler nachspielen“: die Puzzles der Übungsrunde (offline spielbar)' },
  { key: 'rookhub_live_turned', cls: 'session', why: 'Live-Bretter: von Hand gedrehte Bretter (nur diese Sitzung, nicht im Link)' },
  { key: 'rookhub_games_list_view', cls: 'session', why: 'Partienliste: zuletzt gezeigte Lasche und „Nur meine Partien“ für den Zurück-Pfeil der Partie' },
  { key: 'rookhub_stale_route_reload', cls: 'session', why: 'Adressen, die nach „nicht gefunden“ schon einmal neu geladen wurden (Schleifensperre)' },
  { key: 'rookhub_handoff_pending', cls: 'session', why: 'Sprung zwischen *.rookhub.org und *.oberschmid.homes: Prüfwert und Zieladresse, solange die Rückfrage läuft (HandoffService)' },
  { key: 'rookhub_handoff_other_account', cls: 'session', why: 'nach dem Sprung noch zu sagen: hier ist ein anderes Konto angemeldet als auf der Quelle (HandoffService)' },
  { key: 'rookhub_home_legacy', cls: 'session', why: 'Tab kam von der alten Adresse — der Rückweg führt dorthin zurück (partner-site)' },
  { key: 'rookhub_tab_impersonation', cls: 'session', why: 'Impersonation aus einem Sprung (Anmelde-Übergabe): nur dieser Tab, überlagert rookhub_user — SessionStore' },
  { key: 'rookhub_chunk_reload', cls: 'session', why: 'fehlende Lazy-Bündel nach einem Deploy: Zeitpunkt des letzten Neuladens (Schleifensperre)' },

  // --- keine Speicherschlüssel --------------------------------------------------------------------------------------
  { key: 'leaguehub-dev', cls: 'none', why: 'Host-Kennung (partner-site)' },
  { key: 'lh-dialog', cls: 'none', why: 'CSS-Klasse (panelClass)' },
  { key: 'lh-menu', cls: 'none', why: 'CSS-Klasse' },
  { key: 'lh-pick', cls: 'none', why: 'CSS-Klasse' },
];

/** Einordnung eines Schlüssels: der genaueste (längste) passende Eintrag; `null` = nicht eingeordnet. */
export function classifyStorageKey(key: string): StorageKeyEntry | null {
  let best: StorageKeyEntry | null = null;
  for (const e of STORAGE_KEYS) {
    const hit = e.prefix ? key.startsWith(e.key) : key === e.key;
    if (hit && (!best || e.key.length > best.key.length)) best = e;
  }
  return best;
}

/** Präfixe/Schlüssel, die beim Abmelden aus dem localStorage verschwinden (`OfflineService.clearOnLogout`). */
export const LOGOUT_CLEARED_KEYS: readonly string[] = STORAGE_KEYS.filter(e => e.cls === 'user').map(e => e.key);

/** Wird `key` beim Abmelden geräumt? Nur, wenn sein genauester Eintrag `user` ist — ein Gerätewert unter einem
 *  Nutzer-Präfix bliebe so erhalten (die Spec verbietet solche Überlappungen ohnehin). */
export function clearedOnLogout(key: string): boolean {
  return classifyStorageKey(key)?.cls === 'user';
}
