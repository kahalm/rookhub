import { Routes } from '@angular/router';
import { LandingComponent, landingGuard } from './features/landing/landing.component';
import { FeaturePageComponent, featureSlugMatch } from './features/landing/feature-page.component';
import { authGuard } from './core/auth.guard';
import { guestGuard } from './core/guest.guard';
import { adminAreaGuard } from './features/admin/admin-area.guard';
import { coursePlayGuard } from './core/course-play.guard';
import { menuGuard } from './core/menu.guard';
import { gameRedirectGuard } from './features/analysis/game-redirect.guard';
import { shareRedirectGuard } from './core/share-redirect.guard';
import { permissionGuard } from './core/permission.guard';
import { unsavedChangesGuard } from './core/unsaved-changes.guard';
import { courseLanguageReadyGuard } from './features/courses/course-language-ready.guard';
import { puzzleIdMatch } from './core/puzzle-id.match';

export const routes: Routes = [
  // Startadresse (UX-025): angemeldet das Dashboard, Gäste ein OFFENER Bereich. Vorher führte „/“ (und das Logo)
  // auch Gäste aufs Dashboard und damit vor die Anmeldesperre „… um fortzufahren“, obwohl Puzzles, Endless,
  // Punktepartie und Analyse ohne Konto laufen. Ein String-Ziel verhält sich wie das bisherige redirectTo.
  // Steht die übernommene Anmeldung (rh-session, Einmal-Code) erst nach dieser Umleitung, holt
  // HandoffService.leaveGuestStart den Nutzer vom Gast-Einstieg aufs Dashboard.
  // Seit 1.095.0 bekommen Gäste auf „/“ die öffentliche Startseite (vorgerendert für Suchmaschinen,
  // siehe features/landing/landing-content.ts), Angemeldete weiterhin das Dashboard (landingGuard). Gäste kommen von dort
  // mit einem Klick in die offenen Bereiche; GUEST_START_URL bleibt das Rückziel der Rechtsseiten.
  // Seit 1.096.0 ist Englisch die Hauptadresse: `/` Englisch, `/de` Deutsch; `/en` (alte englische Adresse) leitet nginx
  // mit 301 auf `/`, hier dasselbe für die Navigation in der App (Service Worker liefert die index.html).
  // Detailseiten der Funktionen `/features/<slug>` und `/de/features/<slug>` (feature-pages.ts): ohne Guard, nur bekannte
  // Slugs (featureSlugMatch), eager wie die Startseite. `de` und `features` sind als Kurs-Alias reserviert.
  { path: '', pathMatch: 'full', component: LandingComponent, canActivate: [landingGuard], data: { lang: 'en' } },
  { path: 'de', pathMatch: 'full', component: LandingComponent, canActivate: [landingGuard], data: { lang: 'de' } },
  { path: 'en', pathMatch: 'full', redirectTo: '/' },
  { path: 'features/:slug', component: FeaturePageComponent, canMatch: [featureSlugMatch], data: { lang: 'en' } },
  { path: 'de/features/:slug', component: FeaturePageComponent, canMatch: [featureSlugMatch], data: { lang: 'de' } },
  { path: 'login', loadComponent: () => import('./features/auth/login.component').then(m => m.LoginComponent), canActivate: [guestGuard] },
  { path: 'register', loadComponent: () => import('./features/auth/register.component').then(m => m.RegisterComponent), canActivate: [guestGuard] },
  { path: 'forgot-password', loadComponent: () => import('./features/auth/forgot-password.component').then(m => m.ForgotPasswordComponent) },
  { path: 'reset-password', loadComponent: () => import('./features/auth/reset-password.component').then(m => m.ResetPasswordComponent) },
  { path: 'dashboard', loadComponent: () => import('./features/dashboard/dashboard.component').then(m => m.DashboardComponent), canActivate: [authGuard, menuGuard('dashboard')] },
  { path: 'profile', loadComponent: () => import('./features/profile/profile.component').then(m => m.ProfileComponent), canActivate: [authGuard] },
  { path: 'friends', loadComponent: () => import('./features/friends/friends.component').then(m => m.FriendsComponent), canActivate: [authGuard, menuGuard('friends')] },
  { path: 'friends/:userId/stats', loadComponent: () => import('./features/friends/friend-stats.component').then(m => m.FriendStatsComponent), canActivate: [authGuard, menuGuard('friends')] },
  { path: 'friends/:userId/revenge', loadComponent: () => import('./features/friends/friend-revenge.component').then(m => m.FriendRevengeComponent), canActivate: [authGuard, menuGuard('friends')] },
  { path: 'repertoires', loadComponent: () => import('./features/repertoire/repertoire-list.component').then(m => m.RepertoireListComponent), canActivate: [authGuard, menuGuard('repertoires')] },
  // Abweichungs-Trainer (0.892.0): gehört zu keinem einzelnen Repertoire — VOR 'repertoires/:id'; Rechte prüft die API
  // (prep.view bzw. league.view je Gegner-Quelle), daher nur Anmeldung + Menüpunkt wie die Repertoires.
  { path: 'repertoires/deviations', loadComponent: () => import('./features/repertoire/deviations/deviation-trainer.component').then(m => m.DeviationTrainerComponent), canActivate: [authGuard, menuGuard('repertoires')] },
  // Gesamtbaum über alle Repertoires: VOR 'repertoires/:id'
  { path: 'repertoires/tree', loadComponent: () => import('./features/repertoire/merged-tree/merged-tree.component').then(m => m.MergedTreeComponent), canActivate: [authGuard, menuGuard('repertoires')], canDeactivate: [unsavedChangesGuard] },
  // „Stellungen üben“ im Gesamtbaum: VOR 'repertoires/:id/train', sonst wäre „tree“ eine Id.
  { path: 'repertoires/tree/train', loadComponent: () => import('./features/repertoire/merged-tree/merged-train.component').then(m => m.MergedTrainComponent), canActivate: [authGuard, menuGuard('repertoires')] },
  // Lochfinder über die Auswahl des Gesamtbaums: VOR 'repertoires/:id'.
  { path: 'repertoires/holes', loadComponent: () => import('./features/repertoire/merged-holes/merged-holes.component').then(m => m.MergedHolesComponent), canActivate: [authGuard, menuGuard('repertoires')] },
  // „Partien prüfen“ und „Diese Stellen wiederholen“: ebenfalls VOR 'repertoires/:id' und 'repertoires/:id/train'.
  { path: 'repertoires/check', loadComponent: () => import('./features/repertoire/game-check/game-check.component').then(m => m.GameCheckComponent), canActivate: [authGuard, menuGuard('repertoires')] },
  { path: 'repertoires/check/train', data: { positions: 'gameCheck' }, loadComponent: () => import('./features/repertoire/merged-tree/merged-train.component').then(m => m.MergedTrainComponent), canActivate: [authGuard, menuGuard('repertoires')] },
  { path: 'repertoires/:id/train', loadComponent: () => import('./features/repertoire/repertoire-trainer.component').then(m => m.RepertoireTrainerComponent), canActivate: [authGuard, menuGuard('repertoires')] },
  { path: 'repertoires/:id/decisions', loadComponent: () => import('./features/repertoire/decisions/repertoire-decisions.component').then(m => m.RepertoireDecisionsComponent), canActivate: [authGuard, menuGuard('repertoires')] },
  // „Pläne“ eines Repertoires (#72): Stellungen eines Kapitels nebeneinander, Merkregeln aus den eigenen Linien.
  { path: 'repertoires/:id/plans', loadComponent: () => import('./features/repertoire/plans/repertoire-plans.component').then(m => m.RepertoirePlansComponent), canActivate: [authGuard, menuGuard('repertoires')] },
  { path: 'repertoires/:id/flashcards', loadComponent: () => import('./features/courses/flashcards/flashcards.component').then(m => m.FlashcardsComponent), canActivate: [authGuard, menuGuard('repertoires')] },
  { path: 'repertoires/:id', loadComponent: () => import('./features/repertoire/repertoire-detail.component').then(m => m.RepertoireDetailComponent), canActivate: [authGuard, menuGuard('repertoires')] },
  { path: 'puzzles/endless/history', loadComponent: () => import('./features/puzzles/endless-history.component').then(m => m.EndlessHistoryComponent), canActivate: [authGuard] },
  { path: 'puzzles/endless', loadComponent: () => import('./features/puzzles/endless-puzzle.component').then(m => m.EndlessPuzzleComponent) },
  { path: 'puzzles/book/:id', loadComponent: () => import('./features/puzzles/book-puzzle.component').then(m => m.BookPuzzleComponent), canActivate: [courseLanguageReadyGuard] },
  { path: 'puzzles/daily/:date', loadComponent: () => import('./features/puzzles/book-puzzle.component').then(m => m.BookPuzzleComponent) },
  // Nur Zahlen: „/puzzles/irgendwas“ zeigte sonst wortlos ein Zufallspuzzle statt „Seite nicht gefunden“.
  { path: 'puzzles/:id', canMatch: [puzzleIdMatch], loadComponent: () => import('./features/puzzles/puzzle.component').then(m => m.PuzzleComponent) },
  { path: 'puzzles', loadComponent: () => import('./features/puzzles/puzzle.component').then(m => m.PuzzleComponent), canActivate: [menuGuard('puzzles')] },
  { path: 'favorites', loadComponent: () => import('./features/favorites/favorites.component').then(m => m.FavoritesComponent), canActivate: [authGuard, menuGuard('favorites')] },
  // Aufgabenblätter: Übersicht (Zwischenablage + benannte Blätter), ein Blatt bearbeiten, drucken.
  // Die Druckansicht steht VOR `:id`-Varianten mit eigenem Segment — eigene Route, eigener Bauplan.
  { path: 'worksheets', loadComponent: () => import('./features/worksheets/worksheet-list.component').then(m => m.WorksheetListComponent), canActivate: [authGuard, menuGuard('worksheets')] },
  { path: 'worksheets/:id/print', loadComponent: () => import('./features/worksheets/worksheet-print.component').then(m => m.WorksheetPrintComponent), canActivate: [authGuard, menuGuard('worksheets')] },
  { path: 'worksheets/:id', loadComponent: () => import('./features/worksheets/worksheet-detail.component').then(m => m.WorksheetDetailComponent), canActivate: [authGuard, menuGuard('worksheets')] },
  // E-Book-Bibliothek (0.764.0): Übersicht + Leser; Sichtbarkeit je Buch regelt die API (Gruppen), das Menü den Bereich.
  // Ohne authGuard (0.778.0): auch ohne Anmeldung nutzbar — „Alle“-Bücher + eigene anonyme Uploads, beim Anmelden übernommen.
  { path: 'ebooks', loadComponent: () => import('./features/ebooks/ebook-list.component').then(m => m.EbookListComponent), canActivate: [menuGuard('ebooks')] },
  { path: 'maxims', loadComponent: () => import('./features/maxims/maxims.component').then(m => m.MaximsComponent), canActivate: [menuGuard('maxims')] },
  { path: 'ebooks/:id', loadComponent: () => import('./features/ebooks/ebook-reader.component').then(m => m.EbookReaderComponent), canActivate: [menuGuard('ebooks')] },
  { path: 'weekly', loadComponent: () => import('./features/weekly/weekly-list.component').then(m => m.WeeklyListComponent), canActivate: [authGuard, menuGuard('weekly')] },
  // Direkter Link auf EINE Wochenpost: bewusst ohne Guards. Der Server liefert Post, Puzzles
  // und Bestenliste ohnehin anonym aus (AllowAnonymous im WeeklyPostController); der Guard war
  // nur eine Frontend-Schwelle vor bereits offenen Daten. Gewertet wird weiterhin nur
  // eingeloggt — Fortschritt und Versuch sind serverseitig [Authorize].
  { path: 'weekly/:weeklyId', loadComponent: () => import('./features/puzzles/book-puzzle.component').then(m => m.BookPuzzleComponent) },
  // Auftragsseite VOR `analysis` (eigener Pfad; eingeloggt — Aufträge sind serverseitig [Authorize]).
  // Ohne authGuard: die Punktepartie laeuft auch ohne Anmeldung (kuratierter Bestand, Fortschritt
  // an einer anonymen Sitzung am Server) — wie die Puzzles. Das Gate ist allein die
  // Menue-Sichtbarkeit, die dafuer auf „All" steht (MenuRegistry).
  { path: 'master-games', loadComponent: () => import('./features/master-games/master-games.component').then(m => m.MasterGamesComponent), canActivate: [menuGuard('master-games')] },
  { path: 'endgames', loadComponent: () => import('./features/endgames/endgames.component').then(m => m.EndgamesComponent), canActivate: [menuGuard('endgames')] },
  { path: 'endgames/duel/:duel', loadComponent: () => import('./features/endgames/endgame-duel.component').then(m => m.EndgameDuelComponent), canActivate: [menuGuard('endgames')] },
  { path: 'endgames/:theme', loadComponent: () => import('./features/endgames/endgame-play.component').then(m => m.EndgamePlayComponent), canActivate: [menuGuard('endgames')] },
  { path: 'guess/:id', loadComponent: () => import('./features/guess/guess-board.component').then(m => m.GuessBoardComponent), canActivate: [menuGuard('guess')] },
  { path: 'guess', loadComponent: () => import('./features/guess/guess-list.component').then(m => m.GuessListComponent), canActivate: [menuGuard('guess')] },
  // Literal vor Parameter: /analysis/games/:id darf nicht als Auftrags-Id verstanden werden.
  { path: 'analysis/games/:id', loadComponent: () => import('./features/analysis/game-analysis-detail.component').then(m => m.GameAnalysisDetailComponent), canActivate: [authGuard] },
  { path: 'analysis/games', loadComponent: () => import('./features/analysis/game-analyses.component').then(m => m.GameAnalysesComponent), canActivate: [authGuard] },
  { path: 'analysis/jobs', loadComponent: () => import('./features/analysis/analysis-jobs.component').then(m => m.AnalysisJobsComponent), canActivate: [authGuard] },
  // Präsentation: Bildschirm fürs Publikum (ohne Konto) und das Ziel seines QR-Codes.
  { path: 'present', pathMatch: 'full', loadComponent: () => import('./features/present/present-screen.component').then(m => m.PresentScreenComponent) },
  { path: 'present/connect', loadComponent: () => import('./features/present/present-connect.component').then(m => m.PresentConnectComponent), canActivate: [authGuard] },
  // „Gemeinsam analysieren" (1.079.0): Raum über den Link, auch ohne Konto und ohne Menü-Freigabe (eingeladen).
  // Literal vor Parameter: Raum anlegen und hinein (Einstieg aus Live-Brettern und ClubHub, 1.085.0).
  // „Meine Analyseräume“ (1.103.0): eigene und beigetretene Räume.
  { path: 'analysis/rooms', loadComponent: () => import('./features/analysis/room/my-rooms-page.component').then(m => m.MyRoomsPageComponent), canActivate: [authGuard] },
  { path: 'analysis/room/new', loadComponent: () => import('./features/analysis/room/room-start-page.component').then(m => m.RoomStartPageComponent) },
  { path: 'analysis/room/:token', loadComponent: () => import('./features/analysis/room/analysis-room.component').then(m => m.AnalysisRoomComponent) },
  { path: 'analysis/compare/:id', loadComponent: () => import('./features/analysis/move-comparison.component').then(m => m.MoveComparisonComponent), canActivate: [authGuard] },
  { path: 'analysis', loadComponent: () => import('./features/analysis/analysis.component').then(m => m.AnalysisComponent), canActivate: [gameRedirectGuard, menuGuard('analysis')] },
  // Spielervorbereitung (0.636.0): jeden Spieler des Partiebestands (Megabase + Lumbra) suchen und seine Karte lesen —
  // nur mit dem Recht prep.view (ohne es kein Menüpunkt und 403 an der API).
  { path: 'prep', loadComponent: () => import('./features/prep/prep-search.component').then(m => m.PrepSearchComponent), canActivate: [authGuard, permissionGuard('prep.view')] },
  { path: 'prep/:id', loadComponent: () => import('./features/prep/prep-player.component').then(m => m.PrepPlayerComponent), canActivate: [authGuard, permissionGuard('prep.view')] },
  { path: 'games', loadComponent: () => import('./features/games/games-list.component').then(m => m.GamesListComponent), canActivate: [authGuard, menuGuard('games')] },
  // Ziel von „Teilen → RookHub“ (1.153.0): geteiltes Bild — Stellung analysieren oder Partieformular einlesen?
  { path: 'share-image', loadComponent: () => import('./features/share-image/share-image.component').then(m => m.ShareImageComponent), canActivate: [authGuard] },
  // Anmeldung bei Real Chess Training mit dem RookHub-Konto: RCT schickt den Browser hierher (docs/api/rct-anmeldung.md).
  { path: 'connect/rct', loadComponent: () => import('./features/connect/connect-rct.component').then(m => m.ConnectRctComponent), canActivate: [authGuard] },
  // Partieformular einlesen (0.529.0) — Literal VOR games/:id, sonst wäre „scoresheet" eine Partie-Id.
  // Fehler aus Liga/Saison nachspielen (0.748.0) — Literal VOR games/:id.
  { path: 'games/mistakes', loadComponent: () => import('./features/games/mistakes-collection.component').then(m => m.MistakesCollectionComponent), canActivate: [authGuard, menuGuard('games')] },
  { path: 'games/scoresheet', loadComponent: () => import('./features/games/scoresheet-upload.component').then(m => m.ScoresheetUploadComponent), canActivate: [authGuard, menuGuard('scoresheet')] },
  // Partie korrigieren (Züge, Kopfdaten; bei eingelesenen Partien mit Foto und Lesarten).
  { path: 'games/:id/edit', loadComponent: () => import('./features/games/game-edit.component').then(m => m.GameEditComponent), canActivate: [authGuard, menuGuard('games')], canDeactivate: [unsavedChangesGuard] },
  // Eigene Partie als SEITE (statt Dialog, gemeldet 2026-09-23): dieselbe Komponente wie der Teilen-Link, im Modus „own".
  { path: 'games/:id/summary', loadComponent: () => import('./features/games/summary/club-game-summary.component').then(m => m.ClubGameSummaryComponent), canActivate: [authGuard, menuGuard('games')], data: { mode: 'own' } },
  { path: 'games/:id', loadComponent: () => import('./features/games/shared-game.component').then(m => m.SharedGameComponent), canActivate: [authGuard, menuGuard('games')], data: { mode: 'own' } },
  // Vereinspartie aus LeagueHub (0.653.0): dieselbe Partieseite, Bewertungen aus der Hintergrund-Analyse des Vereins.
  // Kein menuGuard — das Recht prüft der Server (`league.view`, sonst 404 → „konnte nicht geladen werden").
  { path: 'club-games/:id/summary', loadComponent: () => import('./features/games/summary/club-game-summary.component').then(m => m.ClubGameSummaryComponent), canActivate: [authGuard] },
  { path: 'club-games/:id', loadComponent: () => import('./features/games/shared-game.component').then(m => m.SharedGameComponent), canActivate: [authGuard], data: { mode: 'club' } },
  { path: 'reconstruct', loadComponent: () => import('./features/reconstruct/reconstruct-list.component').then(m => m.ReconstructListComponent), canActivate: [authGuard, menuGuard('reconstruct')] },
  { path: 'reconstruct/:id', loadComponent: () => import('./features/reconstruct/reconstruct-detail.component').then(m => m.ReconstructDetailComponent), canActivate: [authGuard, menuGuard('reconstruct')] },
  { path: 'remembered', loadComponent: () => import('./features/remembered/remembered-lines.component').then(m => m.RememberedLinesComponent), canActivate: [authGuard, menuGuard('remembered')] },
  { path: 'stats', loadComponent: () => import('./features/stats/stats.component').then(m => m.StatsComponent), canActivate: [authGuard, menuGuard('stats')] },
  { path: 'visitors', loadComponent: () => import('./features/visitors/visitor-origins.component').then(m => m.VisitorOriginsComponent), canActivate: [authGuard, menuGuard('visitors')] },
  { path: 'leaderboards', loadComponent: () => import('./features/leaderboards/leaderboards.component').then(m => m.LeaderboardsComponent), canActivate: [authGuard, menuGuard('leaderboards')] },
  { path: 'training-goals', loadComponent: () => import('./features/training-goals/training-goals.component').then(m => m.TrainingGoalsComponent), canActivate: [authGuard, menuGuard('training-goals')] },
  { path: 'notifications', loadComponent: () => import('./features/notifications/notifications.component').then(m => m.NotificationsComponent), canActivate: [authGuard] },
  { path: 'messages', loadComponent: () => import('./features/messages/messages.component').then(m => m.MessagesComponent), canActivate: [authGuard] },
  // Kurse: jeder Angemeldete, auch ohne sichtbaren Kurs (dort laedt man ein eigenes PGN hoch); den Zugriff je Buch
  // sichern die Endpunkte (404). authGuard statt des frueheren courseAccessGuard (F1-017): gleiche Bedingung, aber
  // Gaeste behalten Ruecksprungziel und Anmelde-Hinweis.
  { path: 'woodpecker', loadComponent: () => import('./features/woodpecker/woodpecker-list.component').then(m => m.WoodpeckerListComponent), canActivate: [authGuard, menuGuard('woodpecker')] },
  { path: 'woodpecker/:planId/recap/:recapId', loadComponent: () => import('./features/puzzles/book-puzzle.component').then(m => m.BookPuzzleComponent), canActivate: [authGuard, menuGuard('woodpecker'), courseLanguageReadyGuard] },
  { path: 'woodpecker/:planId/solve', loadComponent: () => import('./features/puzzles/book-puzzle.component').then(m => m.BookPuzzleComponent), canActivate: [authGuard, menuGuard('woodpecker'), courseLanguageReadyGuard] },
  // Trainerstunden (privat je Konto, docs/frontend/trainerstunden.md): literale Wege vor :id.
  // Video-Archiv „Meine Videos“ (1.180.0): eigene und mit dem Konto geteilte, kein MenuRegistry-Eintrag (Menü nur, wenn es Videos gibt).
  { path: 'my-videos', loadComponent: () => import('./features/user-videos/user-videos-page.component').then(m => m.UserVideosPageComponent), canActivate: [authGuard] },
  // Deep-Link /my-videos/:id → ?v= (gleiche Route, die Seite bleibt beim Wechsel des Videos stehen).
  { path: 'my-videos/:id', redirectTo: ({ params }) => `/my-videos?v=${encodeURIComponent(params['id'] ?? '')}` },
  { path: 'training-videos', loadComponent: () => import('./features/training-videos/training-videos-list.component').then(m => m.TrainingVideosListComponent), canActivate: [authGuard, menuGuard('training-videos')] },
  { path: 'training-videos/questions', loadComponent: () => import('./features/training-videos/training-drill.component').then(m => m.TrainingDrillComponent), canActivate: [authGuard, menuGuard('training-videos')], data: { source: 'questions' } },
  { path: 'training-videos/notebook', loadComponent: () => import('./features/training-videos/training-notebook.component').then(m => m.TrainingNotebookComponent), canActivate: [authGuard, menuGuard('training-videos')] },
  { path: 'training-videos/:id/drill', loadComponent: () => import('./features/training-videos/training-drill.component').then(m => m.TrainingDrillComponent), canActivate: [authGuard, menuGuard('training-videos')] },
  { path: 'training-videos/:id', loadComponent: () => import('./features/training-videos/training-lesson.component').then(m => m.TrainingLessonComponent), canActivate: [authGuard, menuGuard('training-videos')] },
  // Teilen-Link eines Eintrags der Trainerstunden (Wunsch 2026-11-17): ohne Anmeldung, nur lesend, zeitlich begrenzt — der
  // Server prüft das Token bei jeder Anfrage (auch am Video); kein Guard, sonst landete der Gast vor der Anmeldemaske.
  { path: 'tl/:token/drill', loadComponent: () => import('./features/training-videos/training-drill.component').then(m => m.TrainingDrillComponent), data: { mode: 'share' }, canActivate: [shareRedirectGuard('tl', ['drill'])] },
  { path: 'tl/:token', loadComponent: () => import('./features/training-videos/training-lesson.component').then(m => m.TrainingLessonComponent), data: { mode: 'share' }, canActivate: [shareRedirectGuard('tl')] },
  { path: 'courses', loadComponent: () => import('./features/courses/course-list.component').then(m => m.CourseListComponent), canActivate: [authGuard, menuGuard('courses')] },
  { path: 'catalog', loadComponent: () => import('./features/catalog/catalog.component').then(m => m.CatalogComponent), canActivate: [authGuard, menuGuard('catalog')] },
  { path: 'courses/:bookId/chapter/:chapterIndex/browse', loadComponent: () => import('./features/courses/course-browse.component').then(m => m.CourseBrowseComponent), canActivate: [authGuard, menuGuard('courses'), courseLanguageReadyGuard] },
  { path: 'courses/:bookId/browse', loadComponent: () => import('./features/courses/course-browse.component').then(m => m.CourseBrowseComponent), canActivate: [authGuard, menuGuard('courses'), courseLanguageReadyGuard] },
  { path: 'courses/:bookId', loadComponent: () => import('./features/courses/course-detail.component').then(m => m.CourseDetailComponent), canActivate: [authGuard, menuGuard('courses'), courseLanguageReadyGuard] },
  // MUSS vor der :mode-Route stehen, sonst landet „calc" im Buch-Puzzle-Solver.
  { path: 'courses/:bookId/flashcards', loadComponent: () => import('./features/courses/flashcards/flashcards.component').then(m => m.FlashcardsComponent), canActivate: [authGuard, menuGuard('courses'), courseLanguageReadyGuard] },
  { path: 'courses/:bookId/calc', loadComponent: () => import('./features/courses/calc/calculation.component').then(m => m.CalculationComponent), canActivate: [coursePlayGuard, courseLanguageReadyGuard] },
  { path: 'courses/:bookId/chapter/:chapterIndex/:mode', loadComponent: () => import('./features/puzzles/book-puzzle.component').then(m => m.BookPuzzleComponent), canActivate: [coursePlayGuard, courseLanguageReadyGuard] },
  { path: 'courses/:bookId/:mode', loadComponent: () => import('./features/puzzles/book-puzzle.component').then(m => m.BookPuzzleComponent), canActivate: [coursePlayGuard, courseLanguageReadyGuard] },
  { path: 'chessable', loadComponent: () => import('./features/chessable/chessable.component').then(m => m.ChessableComponent), canActivate: [authGuard, menuGuard('chessable')] },
  { path: 'admin', loadComponent: () => import('./features/admin/admin.component').then(m => m.AdminComponent), canActivate: [adminAreaGuard] },
  // Meisterpartie aus dem lokalen Explorer (0.980.0): Linkziel der Beispielpartien in der Partie-Zusammenfassung — ohne Anmeldung,
  // weil die Zusammenfassung auch über Teilen-Links gelesen wird. `?ply=` öffnet die Stellung nach so vielen Halbzügen.
  { path: 'explorer/game/masters/:id', loadComponent: () => import('./features/explorer/master-game.component').then(m => m.MasterGameComponent) },
  // Partie von lichess.org (1.137.0): Linkziel der Explorer-Partien am Analysebrett und der Lichess-Suche in /guess.
  { path: 'explorer/game/lichess/:id', loadComponent: () => import('./features/explorer/master-game.component').then(m => m.MasterGameComponent), data: { source: 'lichess' } },
  // Teilen-Links (g, ga, s/…/club-games, cg, tl, r): wer angemeldet ist und dasselbe auf dem normalen Weg sehen darf, landet per
  // shareRedirectGuard (Wunsch 2026-11-22) gleich auf der vollen Seite — Unterseite und Query bleiben, die Adresse wird ersetzt.
  { path: 'g/:token/summary', loadComponent: () => import('./features/games/summary/club-game-summary.component').then(m => m.ClubGameSummaryComponent), data: { mode: 'own-share' }, canActivate: [shareRedirectGuard('g', ['summary'])] },
  { path: 'g/:token', loadComponent: () => import('./features/games/shared-game.component').then(m => m.SharedGameComponent), canActivate: [shareRedirectGuard('g')] },
  // Anonymer Link der Zusammenfassung einer eigenen Partie (Wunsch 2026-11-15): ohne Anmeldung, ohne Spielernamen (der Server
  // schickt keine) und bewusst OHNE Partieseite dahinter — an /g/:token hängen Seiten und Vorschaubilder mit Namen.
  { path: 'ga/:token/summary', loadComponent: () => import('./features/games/summary/club-game-summary.component').then(m => m.ClubGameSummaryComponent), data: { mode: 'own-anon' }, canActivate: [shareRedirectGuard('ga', ['summary'])] },
  // Vereinspartie über einen LeagueHub-Teilen-Link (0.838.3): ohne Anmeldung, nur Partien der geteilten Begegnung — der Server
  // entscheidet; kein Guard, sonst landete der Gast vor der Anmeldemaske.
  { path: 's/:token/club-games/:id/summary', loadComponent: () => import('./features/games/summary/club-game-summary.component').then(m => m.ClubGameSummaryComponent), data: { mode: 'club-share' }, canActivate: [shareRedirectGuard('s', ['summary'])] },
  { path: 's/:token/club-games/:id', loadComponent: () => import('./features/games/shared-game.component').then(m => m.SharedGameComponent), data: { mode: 'club-share' }, canActivate: [shareRedirectGuard('s')] },
  // Eine einzelne Vereinspartie, per „Teilen-Link kopieren" auf /club-games/:id (2026-11-09): ohne Anmeldung, nur lesend.
  { path: 'cg/:token/summary', loadComponent: () => import('./features/games/summary/club-game-summary.component').then(m => m.ClubGameSummaryComponent), data: { mode: 'club-link' }, canActivate: [shareRedirectGuard('cg', ['summary'])] },
  { path: 'cg/:token', loadComponent: () => import('./features/games/shared-game.component').then(m => m.SharedGameComponent), data: { mode: 'club-link' }, canActivate: [shareRedirectGuard('cg')] },
  { path: 'l/:token', loadComponent: () => import('./features/repertoire/shared-line.component').then(m => m.SharedLineComponent) },
  // Geteilte Rekonstruktion: die ganze Partie samt ihrer Lücken, ohne Anmeldung — man verschickt
  // den Link ja gerade, um jemanden auf die offenen Stellen schauen zu lassen.
  { path: 'r/:token', loadComponent: () => import('./features/reconstruct/shared-reconstruction.component').then(m => m.SharedReconstructionComponent), canActivate: [shareRedirectGuard('r')] },
  // Geteiltes Aufgabenblatt: OHNE Anmeldung durchspielbar — das ist der Sinn des QR-Codes auf dem Ausdruck.
  // Jahresrückblick: eigene Seite (Vorgabe laufendes Jahr, im Januar das vorige) und öffentlicher Link.
  { path: 'year-review', loadComponent: () => import('./features/year-review/year-review.component').then(m => m.YearReviewComponent), canActivate: [authGuard] },
  { path: 'year-review/:year', loadComponent: () => import('./features/year-review/year-review.component').then(m => m.YearReviewComponent), canActivate: [authGuard] },
  { path: 'year/:token', loadComponent: () => import('./features/year-review/shared-year-review.component').then(m => m.SharedYearReviewComponent) },
  { path: 'w/:token', loadComponent: () => import('./features/worksheets/worksheet-solve.component').then(m => m.WorksheetSolveComponent) },
  { path: 'help', loadComponent: () => import('./features/help/help.component').then(m => m.HelpComponent), canActivate: [menuGuard('help')] },
  { path: 'install', loadComponent: () => import('./features/install/install.component').then(m => m.InstallComponent), canActivate: [menuGuard('install')] },
  { path: 'privacy', loadComponent: () => import('./features/legal/privacy.component').then(m => m.PrivacyComponent) },
  { path: 'impressum', loadComponent: () => import('./features/legal/impressum.component').then(m => m.ImpressumComponent) },
  // Abschiedsseite der Browser-Erweiterung RepCheck (öffnet sie nach der Deinstallation): öffentlich, nicht im Menü.
  { path: 'repcheck/bye', loadComponent: () => import('./features/repcheck/repcheck-bye.component').then(m => m.RepcheckByeComponent) },
  { path: 'account-deletion', loadComponent: () => import('./features/legal/account-deletion.component').then(m => m.AccountDeletionComponent) },
  // Turniere sind seit v0.409.0 eine eigene Seite. Diese drei Adressen bleiben hier als
  // AUFFANGSTELLE stehen (nicht ersatzlos gestrichen): alte Lesezeichen, geteilte /t/{id}-Links
  // und die Dashboard-Liste „Abonnierte Turniere" zeigen weiter dorthin — ohne sie fallen sie in
  // die Kurz-URL-Route unten, bekommen 404 und zeigen nur „Seite nicht gefunden“.
  { path: 'tournaments', loadComponent: () => import('./features/tournaments-moved/tournaments-moved.component').then(m => m.TournamentsMovedComponent) },
  { path: 'tournaments/:id', loadComponent: () => import('./features/tournaments-moved/tournaments-moved.component').then(m => m.TournamentsMovedComponent) },
  { path: 't/:id', loadComponent: () => import('./features/tournaments-moved/tournaments-moved.component').then(m => m.TournamentsMovedComponent) },

  // Kurz-URL öffentlicher Kurse: /{slug} → leitet auf den Kurs weiter. MUSS als vorletzte Route
  // stehen (nach allen literalen Top-Level-Routen, vor dem Catch-all), damit sie nur unbekannte
  // Einzelsegmente abfängt und keine echte Seite verdeckt.
  { path: ':slug', loadComponent: () => import('./features/courses/public-slug.component').then(m => m.PublicSlugComponent) },
  // Kapitel-Kurz-URL öffentlicher Kurse: /{slug}/{kapitel} (z. B. /noel/KW46). MUSS die LETZTE
  // Route vor dem Catch-all sein: sie hat zwei freie Segmente und würde sonst jede echte
  // zweiteilige Route verschlucken (/courses/403, /repertoires/12, /tournaments/9, /t/5 …) —
  // niemand käme mehr in seine Kurse. Dieselbe Disziplin wie beim einteiligen ':slug' darüber.
  // Abgesichert durch app.routes.spec.ts (Reihenfolge-Test).
  { path: ':slug/:chapter', loadComponent: () => import('./features/courses/public-slug.component').then(m => m.PublicSlugComponent) },
  // Unbekannte Adressen (UX-026): Hinweisseite OHNE Guard statt stummer Umleitung aufs Dashboard — Gäste sahen dort
  // die Anmeldemaske „… um fortzufahren“ und verloren das Ziel, Angemeldete standen kommentarlos auf dem Dashboard.
  { path: '**', loadComponent: () => import('./shared/not-found/not-found.component').then(m => m.NotFoundComponent) }
];
