using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;

namespace RookHub.Api.Tests;

/// <summary>
/// Statisches Inventar der HTTP-Fläche (Reflection über alle Controller der API-Assembly).
/// Hintergrund: Controller-Tests instanziieren den Controller DIREKT — Attribute wie
/// <c>[Authorize]</c>/<c>[AllowAnonymous]</c> und die Routen-Templates werden dabei nie ausgewertet.
/// Eine fehlende Klassen-Annotation (z. B. WeeklyPostController ohne <c>[Authorize]</c>) oder ein
/// versehentliches <c>[AllowAnonymous]</c> geht heute grün durch die CI und fällt erst in Prod auf.
/// Ein echter Pipeline-Test scheidet aus (siehe Begründung in <see cref="PatScopeFenceTests"/>:
/// <c>Program.cs</c> migriert beim Start gegen eine echte MariaDB), deshalb diese Attribut-Ebene.
/// </summary>
public class EndpointAuthInventoryTests
{
    /// <summary>
    /// Whitelist der ANONYM erreichbaren Endpoints (kein Login nötig). Jeder Eintrag ist eine bewusste
    /// Entscheidung — wächst die Liste durch eine Änderung, MUSS das hier nachgezogen werden.
    /// Umgekehrt: verschwindet ein Eintrag, wurde etwas hinter Auth geschoben (auch bewusst zu prüfen).
    /// </summary>
    private static readonly string[] ExpectedAnonymous =
    [
        "GET /api/explorer/master-games/{id}",                      // ExplorerMasterGameController.Get (Meisterpartie des lokalen Explorers, 0.980.0)
        "GET /api/explorer-games/{source}/{id}",                    // ExplorerGameController.Get (Explorer-/Lichess-Partie + Stand als Punktepartie, 1.137.0)
        "GET /api/ebook-suggestions",                                // EbookSuggestionsController.Info (nur Bücher der Merksatz-Belege)
        "GET /api/maxims",                                           // ChessMaximsController.List (kuratierte Merksätze, 0.917.0)
        "GET /api/book-puzzles/books",                               // BookPuzzleController.GetBooks
        "GET /api/book-puzzles/by-line-id",                          // BookPuzzleController.GetByLineId
        "GET /api/book-puzzles/daily/hall-of-fame",                  // BookPuzzleController.GetDailyHallOfFame
        "GET /api/book-puzzles/daily/leaderboard",                   // BookPuzzleController.GetDailyLeaderboard
        "GET /api/book-puzzles/daily/{date}",                        // BookPuzzleController.GetDaily
        "GET /api/book-puzzles/random",                              // BookPuzzleController.GetRandom
        "GET /api/book-puzzles/{id:int}/next",                       // BookPuzzleController.GetNextInBook
        "GET /api/book-puzzles/{id:int}/random",                     // BookPuzzleController.GetRandomInBook
        "GET /api/book-puzzles/{id:int}/results",                    // BookPuzzleController.GetResults
        "GET /api/book-puzzles/{id:int}/track-counts",               // BookPuzzleController.TrackCounts
        "GET /api/book-puzzles/{id:int}",                            // BookPuzzleController.GetById
        @"GET /api/bot/player-progress/{discordId:regex(^\d{{5,20}}$)}", // BotStatsController.GetPlayerProgress (nur Ziffern, A2-013)
        "POST /api/bot/heartbeat",                                   // BotHeartbeatController.Post (Bot-Signatur IST der Nachweis; ohne sie 401 und keine Heartbeat-Zeile)
        "GET /api/calc-editions/{bookId:int}",                       // CalcSeriesController.ListVisible (freigegebene Ausgaben, Phase 1)
        "GET /api/calculations/books/{bookId}/public",                // CalculationController.GetPublicBook
        "GET /api/courses/by-slug/{slug}",                           // CourseController.ResolvePublicSlug
        "GET /api/courses/by-slug/{slug}/{chapter}",                 // CourseController.ResolvePublicSlugChapter
        "GET /api/courses/{bookId}/public",                          // CourseController.GetPublicCourse
        "GET /api/courses/{bookId:int}/translations",                // CourseTranslationController: nur öffentliche Kurse anonym
        // E-Book-Bibliothek (0.764.0): Datei und Titelbild sind anonym erreichbar, weil <img>, Download-Link und der
        // PDF-Leser keinen Bearer schicken — der Ausweis ?t= (EbookAccessTokens, 12 h) ersetzt ihn; ohne beides 401,
        // und die Sichtbarkeit des Buchs wird je Anfrage gegen die DB geprüft.
        // E-Books ohne Anmeldung (0.778.0): „Alle“-Bücher + eigene anonyme Uploads, Kennung aus X-Visitor-Id.
        "DELETE /api/ebooks/{id:int}",                               // EbooksController.Delete (nur eigene anonyme)
        "GET /api/ebooks",                                           // EbooksController.List
        "GET /api/ebooks/access-token",                              // EbooksController.AccessToken
        "GET /api/ebooks/{id:int}",                                  // EbooksController.Get
        "GET /api/ebooks/{id:int}/diagrams",                         // EbooksController.GetDiagrams
        "GET /api/ebooks/{id:int}/diagrams/{diagramId:int}/game",   // EbooksController.GetDiagramGame (0.831.0, Partiensammlungen)
        "GET /api/ebooks/{id:int}/game-links",                       // EbooksController.GetGameLinks (1.110.0, Partien aus dem Buchtext)
        "GET /api/ebooks/{id:int}/tree",                             // EbooksController.GetTree (0.881.0, Eröffnungsbaum)
        "GET /api/ebooks/{id:int}/progress",                         // EbooksController.GetProgress
        "POST /api/ebooks",                                          // EbooksController.Upload (Kontingent + Gesamtdeckel)
        "PUT /api/ebooks/{id:int}",                                  // EbooksController.Update (nur eigene anonyme)
        "PUT /api/ebooks/{id:int}/progress",                         // EbooksController.SetProgress
        "GET /api/ebooks/{id:int}/cover",                            // EbooksController.GetCover
        "GET /api/ebooks/{id:int}/file",                             // EbooksController.GetFile
        "GET /api/user-videos/{id:int}/subtitles",                   // UserVideosController.Subtitles (<track src> ohne Header: Ausweis ?t=, Zugriff je Anfrage)
        "GET /api/user-videos/{id:int}/transcript",                  // UserVideosController.Transcript (Download-Link ohne Header: Ausweis ?t=, Zugriff je Anfrage)
        "GET /api/user-videos/{id:int}/video",                       // UserVideosController.Video (<video src> ohne Header: Ausweis ?t=, Zugriff je Anfrage)
        "POST /api/user-videos/{id:int}/progress",                   // UserVideosController.SaveProgress (keepalive beim Verlassen/Erweiterung: Ausweis ?t=, Zugriff je Anfrage, 1.187.0)
        "GET /api/training-videos/{id:int}/video",                   // TrainingVideosController.Video (<video src> ohne Header: Ausweis ?t=, Zugriff je Anfrage)
        "GET /api/training-videos/shared/{token}",                   // TrainingVideosController.Shared (Teilen-Link eines Eintrags, nur lesend, ohne Notizen)
        "GET /api/year-review/shared/{token}",                       // YearReviewController.Shared (Jahresrückblick, nur solange der Nutzer den Link eingeschaltet hat)
        "GET /api/training-videos/shared/{token}/video",             // TrainingVideosController.SharedVideo (Token je Bereichsanfrage)
        "GET /api/ebooks/{id:int}/epub/{token}/{**path}",            // EbooksController.GetEpubEntry (Ausweis im Pfad, EPUB als Ordner)
        "GET /api/ebooks/{id:int}/translations/{lang}/epub/{token}/{**path}", // EbooksController.GetTranslatedEpubEntry (0.876.0, Übersetzung als Ordner)
        "GET /api/ebooks/{id:int}/translations/{lang}/file",         // EbooksController.GetTranslatedFile (0.876.0, Ausweis)
        "GET /api/endless/progress/anonymous",                       // EndlessController.GetAnonymousProgress
        // KidHub, die Kinderseite (0.554.0): ganz ohne Konto — Stufen aus markierten Lichess-Puzzles und
        // die Aufgaben der Kurse, die ein Admin mit Book.ForKids freigegeben hat (nie Kalkulationsbuecher).
        // Lesend am "kids-read"-Rate-Limiter (Endlos-Modus: "anonymous-read"). Der Neuaufbau (POST /api/admin/kids/rebuild) bleibt Admin.
        // Live-Bretter der Turnierseite (1.014.0): Stand + SSE-Strom einer Runde, nur verknüpfte Übertragungen, Verbindungen je IP gedeckelt.
        "GET /api/live-boards/{id}",                                 // LiveBoardsController.Status
        "GET /api/live-boards/{id}/rounds/{round:int}/stream",       // LiveBoardsController.Stream
        "GET /api/live-boards/external",                             // LiveBoardsController.External (fremde Übertragung zur Auswahl, 1.025.0)
        "GET /api/live-boards/external/stream",                      // LiveBoardsController.ExternalBoardsStream (nur fremde Bretter, verfolgte Spieler, 1.066.0)
        "GET /api/live-boards/lichess/{roundId}",                    // LiveBoardsController.LichessRound (Lichess-Übertragung live ohne chess-results-Turnier, 1.068.0)
        "GET /api/live-boards/pgn/{roundId}/{gameId}",               // LiveBoardsController.GamePgn (Analysebrett ohne Anmeldung, 1.026.0)
        "POST /api/live-boards/views",                               // LiveBoardsController.CreateView (geteilte Ansicht auch für Gäste, 1.029.0; live-view-write)
        "GET /api/live-boards/views/{token}",                        // LiveBoardsController.GetView
        "PUT /api/live-boards/views/{token}",                        // LiveBoardsController.UpdateView (nur Besitzer: Konto oder X-Live-View-Key)
        "GET /api/live-boards/views/{token}/stream",                 // LiveBoardsController.ViewStream (SSE, folgt Änderungen)
        "GET /api/live-boards/engine-shares/{token}",                // LiveEngineSharesController.Get (Engine im Link, 1.133.0)
        "POST /api/live-boards/engine-shares/{token}/analyse",       // LiveEngineSharesController.Analyse (nur Stellungen der Partie, eine Suche je Engine)
        "POST /api/analysis-rooms",                                  // AnalysisRoomsController.Create (Gemeinsam analysieren, auch Gäste, 1.079.0)
        "GET /api/analysis-rooms/{token}",                           // AnalysisRoomsController.Get
        "POST /api/analysis-rooms/{token}/ops",                      // AnalysisRoomsController.Op (Bearbeiten nur mit Konto des Erstellers oder X-Analysis-Room-Key)
        "POST /api/presentations/screens",                          // PresentationsController.Create (Bildschirm ohne Konto, kann nur anzeigen)
        "GET /api/presentations/screens/{id}/stream",               // PresentationsController.Stream (SSE)
        "GET /api/analysis-rooms/{token}/stream",                    // AnalysisRoomsController.Stream (SSE)
        "GET /api/kids/courses",                                     // KidsController.GetCourses
        "GET /api/kids/courses/{bookId:int}/puzzles",                // KidsController.GetCoursePuzzles
        "GET /api/kids/language-hint",                               // KidsController.GetLanguageHint (Land der IP, lokal nachgeschlagen)
        "GET /api/kids/levels",                                      // KidsController.GetLevels
        "GET /api/kids/levels/{level:int}",                          // KidsController.GetLevel
        "POST /api/kids/endless/batch",                              // KidsController.GetEndlessBatch (Endlos-Modus, Puzzles je Rating-Fenster)
        "GET /api/league/s/{token}",                                 // LeagueShareController.Get (Teilen-Link: EINE Begegnung, Token 144 Bit)
        "GET /api/league/s-game/{token}",                            // LeagueGameShareController.Get (versiegelte Marke: EINE Ligapartie, nur lesen)
        "GET /api/league/s-club-game/{token}",                       // ClubGameLinkController.Get (EINE Vereinspartie, nur lesen, Token 128 Bit)
        "GET /api/league/s-club-game/{token}/evals",                 // ClubGameLinkController.Evals (Bewertungen derselben Partie)
        "GET /api/league/s-club-game/{token}/comparisons",           // ClubGameLinkController.Comparisons (Fehler-Vergleiche ohne Titel/Fehler)
        "GET /api/league/s-club-game/{token}/summary",               // ClubGameLinkController.Summary (nur fertiger Text, Namensprüfung)
        "GET /api/league/s-club-game/{token}/summary/exercises",     // ClubGameLinkController.SummaryExercises (Lichess-Aufgaben zu den Mattbildern, 0.960.0)
        "GET /api/league/s/{token}/sources",                         // LeagueShareController.Sources (nur Zahlen: Partien je Quelle, 0.627.0)
        "GET /api/league/s/{token}/forecast-stats",                  // LeagueShareController.ForecastStats (nur Zahlen + Liga-Namen, 0.650.0)
        "GET /api/league/s/{token}/games",                           // LeagueShareController.FixtureGames (Paarungen der geteilten Begegnung, 0.673.0)
        "GET /api/league/s/{token}/lineups",                         // LeagueShareController.Lineups (Aufstellungen der Runde des Links, nur lesen, 0.838.0)
        "POST /api/league/s/{token}/club/batches",                   // LeagueShareClubController.BatchStart (Stapel-Upload, 0.651.0)
        "POST /api/league/s/{token}/club/batches/{key}/files",       // LeagueShareClubController.BatchFile (ein Bild, Tagesdeckel je IP)
        "POST /api/league/s/{token}/club/batches/{key}/finish",      // LeagueShareClubController.BatchFinish (Glocke an Admins)
        "POST /api/league/s/{token}/player/{fide}/accounts",         // LeagueShareController.AddAccount (Online-Konto ohne Anmeldung, „anonym", 0.630.0)
        "GET /api/league/s/{token}/player/{fide}",                   // LeagueShareController.Player (nur Spieler der geteilten Meldeliste)
        "GET /api/league/s/{token}/player/{fide}/pgn",               // LeagueShareController.Pgn (dito)
        "GET /api/league/s/{token}/player/{fide}/tree",              // LeagueShareController.Tree (Eröffnungsbaum, dito)
        "GET /api/league/s/{token}/player/{fide}/profile",           // LeagueShareController.Profile (gefiltertes Eröffnungsprofil, dito)
        "GET /api/league/s/{token}/player/{fide}/recent",            // LeagueShareController.Recent (letzte Partien samt PGN, dito)
        // Vereins-Datenbank über einen gültigen Teilen-Link, ohne Konto (Wunsch 2026-09-28) — der Link ist der Nachweis,
        // eine Einlesung gehört dem Browser mit ihrem geheimen Schlüssel; Formulare 10/IP + 100/Tag (LeagueShareClubController)
        "POST /api/league/s/{token}/club/games/preview",
        "POST /api/league/s/{token}/club/games/import",
        "POST /api/league/s/{token}/club/games",
        "POST /api/league/s/{token}/club/games/lichess",     // öffentliche Lichess-Studie (nur die feste Lichess-API)
        "POST /api/league/s/{token}/club/games/chessbase",   // ChessBase-Datenbank → PGN (nur Umwandlung, speichert nichts)
        "GET /api/league/s/{token}/club/players",
        "GET /api/league/s/{token}/club/games/{id:int}",         // LeagueShareClubController.Game (nur Partien der Begegnung des Links, 0.838.3)
        "GET /api/league/s/{token}/club/games/{id:int}/comparisons",   // LeagueShareClubController.GameComparisons (nur lesend, dito)
        "GET /api/league/s/{token}/club/games/{id:int}/summary",       // LeagueShareClubController.GameSummary (nur lesend, dito)
        "GET /api/league/s/{token}/club/games/{id:int}/summary/exercises", // LeagueShareClubController.GameSummaryExercises (0.960.0)
        "GET /api/league/s/{token}/club/games/{id:int}/evals",   // LeagueShareClubController.GameEvals (dito)
        "POST /api/league/s/{token}/club/match",
        "POST /api/league/s/{token}/club/pairings",                  // LeagueClubShareController.Pairings (Vorschläge Ligapaarung, 0.678.0)
        "GET /api/league/s/{token}/club/scoresheet/status",
        "POST /api/league/s/{token}/club/scans",
        "POST /api/league/s/{token}/club/scans/lookup",
        // Entwürfe der PGN-Importe ohne Konto (0.595.0): der Teilen-Link ist der Nachweis, der Schlüssel der Zugriff.
        "POST /api/league/s/{token}/club/drafts",
        "POST /api/league/s/{token}/club/drafts/lookup",
        "GET /api/league/s/{token}/club/drafts/{key}",
        "PUT /api/league/s/{token}/club/drafts/{key}",
        "DELETE /api/league/s/{token}/club/drafts/{key}",
        "GET /api/league/s/{token}/club/scans/{key}",
        "GET /api/league/s/{token}/club/scans/{key}/photo",
        "POST /api/league/s/{token}/club/scans/{key}/resolve",
        "DELETE /api/league/s/{token}/club/scans/{key}",
        // „+"-Markierungen ohne Anmeldung (0.847.0): der Aufrufer ist dann die anonyme Kennung aus X-Visitor-Id —
        // man sieht und ändert nur die eigenen; claim-session (ins Konto übernehmen) bleibt angemeldet.
        "GET /api/positions/marked",
        "POST /api/positions/marked",
        "DELETE /api/positions/marked",
        "PUT /api/positions/marked/notes",          // 0.862.0: Schlagworte + Kommentar, wie das Markieren auch ohne Konto
        "GET /api/positions/marked/notes/history",  // 0.862.1: frühere Fassungen davon (nur die eigenen)
        // Punktepartie ohne Anmeldung (0.459.0): spielbar ist NUR der kuratierte Bestand
        // (GameAnalysis.IsPublic), der Fortschritt haengt an einer anonymen Sitzung am SERVER —
        // die Fortsetzung verlaesst ihn damit weiterhin nicht. Alle sechs haengen am
        // "anonymous-read"- bzw. "anonymous-write"-Rate-Limiter und pruefen die Sitzungskennung.
        "GET /api/game-analyses/public",                             // GameAnalysisController.ListPublic
        "GET /api/guess-tree",                                       // GuessTreeController.Branch
        "GET /api/guess-tree/count",                                 // GuessTreeController.Count (1.136.0, Zug raten am Analysebrett)
        // Der Stellungsfilter braucht neben dem Baum auch die LISTE des Rohbestands (0.475.5) —
        // Kopfdaten ohne Zuege und ohne Anmerkungen, derselbe Zuschnitt wie der Baum. Das
        // ANFORDERN einer Partie bleibt angemeldet (POST .../request traegt kein AllowAnonymous).
        "GET /api/library-games",                                    // LibraryGameController.Search
        // „Frag die Kommentare" (0.536.0): wie die Namenssuche ohne Anmeldung — Kopfdaten + Kommentar-Auszüge, keine Züge.
        "GET /api/library-games/semantic",                          // LibraryGameController.Semantic
        // Meisterpartien-Suche (1.038.0): dieselben Kopfdaten wie die Namenssuche, mit Spieler-/Jahr-/ECO-Filtern.
        "GET /api/library-games/search",                            // LibraryGameController.Find
        "GET /api/guess-sessions/anonymous",                         // GuessSessionAnonymousController.List
        "GET /api/guess-sessions/anonymous/{id:int}",                // GuessSessionAnonymousController.Get
        "GET /api/guess-sessions/anonymous/{id:int}/review",         // GuessSessionAnonymousController.Review
        "GET /api/games/shared/{token}",                             // GamesController.GetShared
        "GET /api/game-analyses/shared/{token}/alternatives",        // GameAnalysisController.SharedAlternatives (Lc0 des Besitzers am Teilen-Link, 0.819.0)
        "GET /api/game-analyses/shared/{token}/alternatives/{id:int}/evals", // GameAnalysisController.SharedAlternativeEvals
        // Die Bewertungskurve unter der geteilten Partie — anonym NUR die vom Besitzer verknuepfte
        // Analyse (der Teilende hat die Partie samt Kurve geteilt); ANLEGEN bleibt angemeldet.
        "GET /api/games/shared/{token}/evals",                       // GamesController.SharedEvals
        // „Warum war das ein Fehler?" (0.534.0): die Erklaerungen der vom Besitzer verknuepften Analyse LESEN —
        // wie die Kurve hinter dem Teilen-Link. Erzeugen bleibt angemeldet (POST nur an der eigenen Partie).
        "GET /api/games/shared/{token}/summary",                     // GameSummaryController.GetShared (nur der fertige Text, 0.934.0)
        "GET /api/games/shared/{token}/summary/exercises",           // GameSummaryController.SharedExercises (Lichess-Aufgaben, 0.960.0)
        // Anonymer Link der Zusammenfassung (0.984.0, /ga/{token}/summary): Partie ohne Kopfdaten und Text ohne Namen (AnonGameShares).
        "GET /api/games/anon/{token}",                               // GameSummaryController.GetAnon
        "GET /api/games/anon/{token}/summary",                       // GameSummaryController.GetAnonSummary
        "GET /api/games/anon/{token}/evals",                         // GameSummaryController.GetAnonEvals (nur Zahlen, ohne analysisId, 1.055.0)
        "GET /api/games/shared/{token}/explanations",                // GameExplanationController.GetShared
        "GET /api/games/shared/{token}/similar",                     // SimilarGamesController.Shared (Kopfdaten des Rohbestands, ohne Züge)
        "GET /api/reconstructions/shared/{token}",                   // GameReconstructionController.Shared (Teilen-Link /r/{token})
        "GET /api/menu",                                             // MenuController.Get
        "GET /api/og/img/{kind}/{id}.png",                           // OgController.Image
        "GET /api/og/render",                                        // OgController.Render
        "GET /api/puzzles/random",                                   // PuzzleController.GetRandom
        "GET /api/puzzles/rating-range",                             // PuzzleController.GetRatingRange
        "GET /api/puzzles/stats/anonymous",                          // PuzzleController.GetAnonymousStats
        "GET /api/puzzles/themes",                                   // PuzzleController.GetThemes
        "GET /api/puzzles/{id:int}",                                 // PuzzleController.GetById
        "GET /api/repertoires/shared-line/{token}",                  // RepertoireController.GetSharedLine
        "GET /api/tablebase",                                        // TablebaseController.Get (Endspiel-Datenbank, Analysebrett ist offen)
        "GET /api/games/shared/{token}/roasts/{roastId:int}",        // GameRoastController.GetShared (freigegebener Roast am Teilen-Link, 0.742.0)
        "GET /api/tournaments/{id}/pairings",                        // TournamentProxyController.GetPairings
        "GET /api/tournaments/{id}/players/{snr:int}/results",       // TournamentProxyController.GetPlayerResults
        "GET /api/tournaments/{id}/players",                         // TournamentProxyController.GetPlayers
        "GET /api/tournaments/{id}/teams/{snr}",                     // TournamentProxyController.GetTeamDetail
        "GET /api/tournaments/{id}/teams",                           // TournamentProxyController.GetTeams
        "GET /api/tournaments/{id}",                                 // TournamentProxyController.GetById
        // Seit 0.643.0 ist die Turnierseite ohne Konto voll benutzbar: Kalender lesen (gedrosselt je Adresse,
        // directory-read) und ein Turnier holen lassen (user-crawl, je Adresse). Schreiben bleibt beim Konto.
        "POST /api/tournaments/crawl",                               // TournamentProxyController.Crawl
        "GET /api/tournaments/crawl/{jobId}",                        // TournamentProxyController.GetCrawlStatus
        "GET /api/tournament-directory",                             // TournamentDirectoryController.Search
        "GET /api/tournament-directory/map",                         // TournamentDirectoryController.Map
        "GET /api/tournament-directory/calendar",                    // TournamentDirectoryController.Calendar
        "GET /api/tournament-directory/{id}",                        // TournamentDirectoryController.Get
        "GET /api/tournament-directory/places",                      // TournamentDirectoryController.Places
        "GET /api/tournament-directory/places/nearest",              // TournamentDirectoryController.NearestPlace
        // Das TOKEN ist der Nachweis (wie beim Partie-/Linien-Link): Es steht als QR-Code auf dem
        // gedruckten Aufgabenblatt und soll ohne Konto loesbar sein — genau dafuer teilt man es.
        "GET /api/worksheets/shared/{token}",                        // WorksheetController.Shared
        "GET /api/weekly-posts/{id}/puzzles",                        // WeeklyPostController.GetPuzzles
        "GET /api/weekly-posts/{id}/results",                        // WeeklyPostController.GetResults
        "GET /api/weekly-posts/{id}",                                // WeeklyPostController.GetById
        "GET /api/weekly-posts",                                     // WeeklyPostController.GetAll
        "POST /api/auth/forgot-password",                            // AuthController.ForgotPassword
        "POST /api/auth/rh-session/handoff",                         // AuthController.HandoffExchange (Einmal-Code + geteiltes Cookie desselben Kontos sind der Nachweis; der Aufrufer ist hier noch nicht angemeldet)
        "POST /api/auth/rh-session",                                 // AuthController.SharedSession (das Cookie der Elterndomaene IST der Nachweis; der Aufrufer ist hier noch nicht angemeldet)
        "POST /api/auth/rh-session/end",                             // AuthController.EndSharedSession (Abmelden loescht nur ein Cookie — dafuer angemeldet sein zu muessen waere die verkehrte Antwort)
        "POST /api/rct-connect/exchange",                            // RctConnectController.Exchange (nur die RCT-API: gemeinsames Geheimnis im Header + Einmal-Code + PKCE)
        "POST /api/rct-connect/access",                              // RctConnectController.Access (nur die RCT-API: gemeinsames Geheimnis im Header; Antwort ist allein ja/nein)
        "POST /api/rct-connect/training",                            // RctConnectController.Training (nur die RCT-API: gemeinsames Geheimnis im Header; Tagessummen, Antwort nennt nur abgewiesene Konten)
        "POST /api/auth/login",                                      // AuthController.Login
        "POST /api/auth/register",                                   // AuthController.Register
        "POST /api/auth/reset-password",                             // AuthController.ResetPassword
        "POST /api/book-puzzles/{id:int}/attempt/anonymous",         // BookPuzzleController.RecordAnonymousAttempt
        "POST /api/book-puzzles/{id:int}/track",                     // BookPuzzleController.Track
        "POST /api/ci/build-report",                                 // CiBuildReportController.Report
        "POST /api/ci/gh-webhook",                                   // CiBuildReportController.GithubWebhook
        "POST /api/client-log",                                      // ClientLogController.Post
        "POST /api/repcheck/uninstall",                              // RepCheckFarewellController (Abschiedsseite, anonymous-write, ohne IP)
        "POST /api/endless/sessions/anonymous",                      // EndlessController.RecordAnonymousSession
        "POST /api/guess-sessions/anonymous",                        // GuessSessionAnonymousController.Start
        "POST /api/guess-sessions/anonymous/{id:int}/guess",         // GuessSessionAnonymousController.Guess
        "DELETE /api/guess-sessions/anonymous/{id:int}",             // GuessSessionAnonymousController.Delete
        "POST /api/endless/sessions/bulk/anonymous",                 // EndlessController.BulkImportAnonymousSessions
        "POST /api/extension/chessable/review-lines/anon",           // ExtensionController.ChessableReviewLinesAnon (uid-based, token-less)
        "POST /api/extension/guest",                                 // ExtensionGuestController.CreateGuest (RepCheck-Gastprofil, Drossel auth je Adresse, 1.171.0)
        "POST /api/external-engine/work",                            // ExternalEngineController.Acquire (Long-Poll des Engine-Providers; das providerSecret IST der Nachweis, unbekannt = 204)
        "POST /api/external-engine/work/{id}",                       // ExternalEngineController.Submit (Upload; die Kennung des abgeholten Auftrags IST der Nachweis)
        "POST /api/puzzles/random-batch",                            // PuzzleController.GetRandomBatch
        "POST /api/puzzles/{id}/attempt/anonymous",                  // PuzzleController.RecordAnonymousAttempt
        // „Teilen → RookHub“ (0.883.0): Android schickt das geteilte Foto ohne Bearer; es liegt nur kurz unter einem
        // Zufallsschlüssel, abgeholt wird angemeldet (GET/DELETE /api/scoresheets/share/{token} bleiben hinter Auth).
        "POST /api/scoresheets/share",                               // ScoresheetShareController.Share
        "POST /api/token/test",                                      // TokenController.Test (Vorabpruefung des Engine-Providers; der Token steht im RUMPF, Lichess-Form)
        "PUT /api/endless/progress/anonymous",                       // EndlessController.SaveAnonymousProgress
    ];

    internal record Endpoint(string Method, string Template, bool Anonymous);

    internal static List<Endpoint> Inventory()
    {
        var result = new List<Endpoint>();
        var asm = typeof(RookHub.Api.Controllers.Accounts.ProfileController).Assembly;
        foreach (var type in asm.GetTypes()
                     .Where(t => t.IsClass && !t.IsAbstract && typeof(ControllerBase).IsAssignableFrom(t))
                     .OrderBy(t => t.Name, StringComparer.Ordinal))
        {
            var prefix = (type.GetCustomAttribute<RouteAttribute>(inherit: true)?.Template ?? "")
                .Replace("[controller]", type.Name.EndsWith("Controller", StringComparison.Ordinal)
                    ? type.Name[..^"Controller".Length]
                    : type.Name, StringComparison.Ordinal);
            var classAnon = type.GetCustomAttributes<AllowAnonymousAttribute>(inherit: true).Any();
            var classAuth = type.GetCustomAttributes<AuthorizeAttribute>(inherit: true).Any();

            foreach (var m in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                         .Where(m => !m.IsSpecialName && m.GetCustomAttribute<NonActionAttribute>() == null))
            {
                var verbs = m.GetCustomAttributes<HttpMethodAttribute>(inherit: true).ToList();
                if (verbs.Count == 0) continue;   // keine Action — dass es keine verblose öffentliche Methode gibt, hält NoVerblessPublicMethods fest
                var anon = classAnon || m.GetCustomAttributes<AllowAnonymousAttribute>(inherit: true).Any()
                           || (!classAuth && !m.GetCustomAttributes<AuthorizeAttribute>(inherit: true).Any());
                foreach (var v in verbs)
                {
                    var t = v.Template ?? "";
                    var full = t.StartsWith('/') || t.StartsWith("~/", StringComparison.Ordinal)
                        ? t.TrimStart('~').TrimStart('/')
                        : string.Join('/', new[] { prefix, t }.Where(s => s.Length > 0));
                    foreach (var verb in v.HttpMethods)
                        result.Add(new Endpoint(verb, "/" + full, anon));
                }
            }
        }
        return result;
    }

    [Fact]
    public void AnonymousEndpoints_MatchWhitelist()
    {
        var actual = Inventory().Where(e => e.Anonymous)
            .Select(e => $"{e.Method} {e.Template}")
            .Distinct().OrderBy(s => s, StringComparer.Ordinal).ToList();
        var expected = ExpectedAnonymous.OrderBy(s => s, StringComparer.Ordinal).ToList();

        var added = actual.Except(expected).ToList();
        var removed = expected.Except(actual).ToList();
        Assert.True(added.Count == 0,
            "NEU anonym erreichbar (gewollt? sonst [Authorize] ergänzen; wenn gewollt: Whitelist erweitern):\n  "
            + string.Join("\n  ", added));
        Assert.True(removed.Count == 0,
            "Nicht mehr anonym erreichbar (Whitelist aufräumen):\n  " + string.Join("\n  ", removed));
    }

    /// <summary>Admin-Endpoints, die BEWUSST ohne Berechtigungsattribut auskommen. Leer heißt:
    /// jede Action unter <c>api/admin…</c> braucht eine Berechtigung.</summary>
    private static readonly string[] AdminWithoutPermission = [];

    [Fact]
    public void AdminEndpoints_RequireAPermission()
    {
        // Das anonym-Inventar oben deckt nur „Login nötig ja/nein" ab. Die Stufe DARÜBER war
        // ungeprüft: `AdminController` (Route api/admin) trägt auf Klassenebene nur [Authorize],
        // die Berechtigung hängt je Action. Eine neue Action ohne [HasPermission] wäre damit für
        // JEDEN eingeloggten Nutzer aufrufbar — und ein direkter Controller-Test wertet Attribute
        // ohnehin nie aus (siehe Klassenkommentar).
        var unguarded = new List<string>();
        var adminSeen = new List<string>();
        var asm = typeof(RookHub.Api.Controllers.Accounts.ProfileController).Assembly;
        foreach (var type in asm.GetTypes()
                     .Where(t => t.IsClass && !t.IsAbstract && typeof(ControllerBase).IsAssignableFrom(t))
                     .OrderBy(t => t.Name, StringComparer.Ordinal))
        {
            var prefix = (type.GetCustomAttribute<RouteAttribute>(inherit: true)?.Template ?? "")
                .Replace("[controller]", type.Name.EndsWith("Controller", StringComparison.Ordinal)
                    ? type.Name[..^"Controller".Length]
                    : type.Name, StringComparison.Ordinal);
            var classGuard = HasPermissionOrRole(type.GetCustomAttributes<AuthorizeAttribute>(inherit: true));

            foreach (var m in type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                         .Where(m => !m.IsSpecialName && m.GetCustomAttribute<NonActionAttribute>() == null))
            {
                var verbs = m.GetCustomAttributes<HttpMethodAttribute>(inherit: true).ToList();
                if (verbs.Count == 0) continue;
                var guarded = classGuard || HasPermissionOrRole(m.GetCustomAttributes<AuthorizeAttribute>(inherit: true));
                foreach (var v in verbs)
                {
                    var t = v.Template ?? "";
                    var full = t.StartsWith('/') || t.StartsWith("~/", StringComparison.Ordinal)
                        ? t.TrimStart('~').TrimStart('/')
                        : string.Join('/', new[] { prefix, t }.Where(s => s.Length > 0));
                    if (!full.StartsWith("api/admin", StringComparison.OrdinalIgnoreCase)) continue;
                    foreach (var verb in v.HttpMethods)
                    {
                        adminSeen.Add($"{verb} /{full}");
                        if (!guarded) unguarded.Add($"{verb} /{full}");
                    }
                }
            }
        }

        // Der Test darf nicht dadurch grün werden, dass er gar keine Admin-Action FINDET
        // (Routen-Präfix umbenannt, Reflection ins Leere gelaufen).
        Assert.True(adminSeen.Count > 20, $"Nur {adminSeen.Count} Admin-Actions gefunden — Inventar kaputt?");

        var unexpected = unguarded.Distinct().Except(AdminWithoutPermission)
            .OrderBy(s => s, StringComparer.Ordinal).ToList();
        Assert.True(unexpected.Count == 0,
            "Admin-Endpoint OHNE Berechtigung (für JEDEN eingeloggten Nutzer aufrufbar — "
            + "[HasPermission(…)] ergänzen; wenn wirklich gewollt: AdminWithoutPermission erweitern):\n  "
            + string.Join("\n  ", unexpected));
    }

    /// <summary><c>[HasPermission]</c> ist ein <c>AuthorizeAttribute</c> mit Policy; ein
    /// <c>[Authorize(Roles=…)]</c> zählt ebenso als Berechtigungsstufe. Ein nacktes
    /// <c>[Authorize]</c> (nur „eingeloggt") zählt NICHT.</summary>
    private static bool HasPermissionOrRole(IEnumerable<AuthorizeAttribute> attrs)
        => attrs.Any(a => a is RookHub.Api.Authorization.HasPermissionAttribute
                          || !string.IsNullOrEmpty(a.Roles)
                          || !string.IsNullOrEmpty(a.Policy));

    /// <summary>
    /// Öffentliche Instanzmethoden ohne Verb-Attribut und ohne <c>[NonAction]</c> registriert MVC als Action OHNE
    /// Verb-Einschränkung auf der Klassen-Route — die Inventare oben überspringen sie (keine Verben), sie sind aber
    /// erreichbar. So lagen <c>ChessableController.OnActionExecuting/OnActionExecuted</c> (IActionFilter an einem
    /// <c>ControllerBase</c>) als zwei Catch-all-Actions auf <c>api/Chessable</c>: AmbiguousMatch-500 vor Auth und
    /// Rate-Limiter, Swagger-Dokument kaputt (Codereview 2026-09-29, N11-001). An einem anonymen Controller wäre
    /// eine solche Hilfsmethode still ein anonymer Endpunkt.
    /// </summary>
    [Fact]
    public void NoVerblessPublicMethods()
    {
        var asm = typeof(RookHub.Api.Controllers.Accounts.ProfileController).Assembly;
        var verbless = asm.GetTypes()
            .Where(t => t.IsClass && !t.IsAbstract && typeof(ControllerBase).IsAssignableFrom(t))
            .SelectMany(t => t.GetMethods(BindingFlags.Public | BindingFlags.Instance)
                .Where(m => m.DeclaringType != typeof(object) && !m.IsSpecialName && !m.IsGenericMethodDefinition
                            && m.GetCustomAttribute<NonActionAttribute>(inherit: true) == null
                            && !m.GetCustomAttributes<HttpMethodAttribute>(inherit: true).Any())
                .Select(m => $"{t.Name}.{m.Name}"))
            .OrderBy(s => s, StringComparer.Ordinal)
            .ToList();
        Assert.True(verbless.Count == 0,
            "Öffentliche Methode ohne [Http…] und ohne [NonAction] (MVC macht daraus eine verblose Action):\n  "
            + string.Join("\n  ", verbless));
    }

    [Fact]
    public void NoDuplicateRouteTemplates()
    {
        // Zwei Actions mit identischem Verb+Template werfen erst zur Laufzeit eine
        // AmbiguousMatchException — und zwar erst beim ersten Aufruf, nicht beim Start.
        var dupes = Inventory()
            .GroupBy(e => $"{e.Method} {e.Template}", StringComparer.Ordinal)
            .Where(g => g.Count() > 1)
            .Select(g => g.Key)
            .ToList();
        Assert.True(dupes.Count == 0, "Doppelte Routen: " + string.Join(", ", dupes));
    }
}
