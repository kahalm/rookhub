using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Ebooks;

/// <summary>Eine Datei (ein Format) eines E-Books.</summary>
public class EbookFileDto
{
    public int Id { get; set; }
    public string Format { get; set; } = string.Empty;
    public string FileName { get; set; } = string.Empty;
    public long SizeBytes { get; set; }
    /// <summary>Abgeleitete Lesefassung (aus DJVU umgewandelt bzw. leichtes PDF zu einem übergroßen Scan).</summary>
    public bool Derived { get; set; }
}

/// <summary>Lesestand des Nutzers in einem Buch.</summary>
public class EbookProgressDto
{
    public int Page { get; set; }
    public int? PageCount { get; set; }
    /// <summary>EPUB: CFI der Lesestelle; PDF: leer.</summary>
    public string? Locator { get; set; }
    public DateTime UpdatedAt { get; set; }
}

/// <summary>Ein E-Book in Übersicht und Leser.</summary>
public class EbookDto
{
    public int Id { get; set; }
    public string Title { get; set; } = string.Empty;
    public string Author { get; set; } = string.Empty;
    public int? Year { get; set; }
    public List<string> Tags { get; set; } = new();
    public string? Description { get; set; }
    public int? TargetMinElo { get; set; }
    /// <summary>Startmodus des Bretts (0.781.0): view/free/calc/solve/maia — wirksam, Standard „solve“.</summary>
    public string DefaultBoardMode { get; set; } = "solve";
    /// <summary><c>upload</c> oder <c>library</c>.</summary>
    public string Source { get; set; } = "upload";
    public int? PageCount { get; set; }
    public bool HasCover { get; set; }
    /// <summary><c>pending</c> / <c>done</c> / <c>failed</c> / <c>unsupported</c> — Stand der Diagramm-Erkennung.</summary>
    public string DiagramState { get; set; } = "pending";
    public int DiagramCount { get; set; }
    /// <summary>Hintergrundschritte stehen noch aus (Titelbild, Umwandlung, Diagramme, Prüfung) — Karte zeigt „wird verarbeitet“.</summary>
    public bool Processing { get; set; }
    /// <summary><c>notneeded</c> / <c>pending</c> / <c>done</c> / <c>failed</c> — DJVU→PDF-Umwandlung.</summary>
    public string ConversionState { get; set; } = "notneeded";
    public int? OwnerUserId { get; set; }
    public string? OwnerName { get; set; }
    public bool IsOwner { get; set; }
    /// <summary>Darf der Aufrufer Metadaten, Freigabe und Löschen — Besitzer oder Verwalter.</summary>
    public bool CanManage { get; set; }
    /// <summary>Freigegebene Gruppen — nur gefüllt, wenn <see cref="CanManage"/>.</summary>
    public List<int>? GroupIds { get; set; }
    public List<EbookFileDto> Files { get; set; } = new();
    /// <summary>Format der Hauptdatei (PDF liest der Browser); <c>null</c> ohne Dateien.</summary>
    public string? PrimaryFormat { get; set; }
    public EbookProgressDto? Progress { get; set; }
    /// <summary>Sprache des Buchtexts (0.876.0, ISO 639-1); <c>null</c> = nicht bestimmt/unklar.</summary>
    public string? Language { get; set; }
    /// <summary>Fertige Übersetzungen (Zielsprachen, z. B. <c>["en"]</c>) — der Leser bietet „Original / English“ an (0.876.0).</summary>
    public List<string> Translations { get; set; } = new();
    /// <summary>Übersetzte Titel je fertiger Zielsprache (0.896.0, z. B. <c>{ "en": "…" }</c>) — die Bibliothek zeigt den Titel
    /// in der Sprache, in der man das Buch lesen kann; fehlt eine Sprache, ist der Titel noch nicht übersetzt.</summary>
    public Dictionary<string, string> TranslatedTitles { get; set; } = new();
    /// <summary>Es gibt einen Eröffnungsbaum (0.881.0) — der Leser bietet den Brett-Modus „Baum“ an.</summary>
    public bool HasTree { get; set; }
    /// <summary>Sammlung des Buchs (0.787.0); <c>null</c> = keine.</summary>
    public EbookCollectionDto? Collection { get; set; }
    /// <summary>Dieser Eintrag steht in der Liste STELLVERTRETEND für seine Sammlung (Ordner-Karte, Titelbild von ihm).</summary>
    public bool CollectionStub { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    /// <summary>Nur in der Antwort des Uploads (0.863.0): vorhandene Bücher, die WAHRSCHEINLICH dasselbe sind (ähnlicher
    /// Text, gleicher Titel + Autor) — die Oberfläche fragt „Ist das eines dieser Bücher?“. Sonst <c>null</c>.</summary>
    public List<EbookDuplicateDto>? PossibleDuplicates { get; set; }
}

/// <summary>Ein vorhandenes Buch, das ein Upload womöglich doppelt (0.863.0): im 409 <c>ebook_duplicate_book</c> /
/// <c>ebook_duplicate_file</c> unter <c>details.books</c> und in <see cref="EbookDto.PossibleDuplicates"/>.</summary>
public class EbookDuplicateDto
{
    public int Id { get; set; }
    public string Title { get; set; } = string.Empty;
    public string Author { get; set; } = string.Empty;
    public int? Year { get; set; }
    /// <summary>Formate der eigenen (nicht abgeleiteten) Dateien, bevorzugtes zuerst.</summary>
    public List<string> Formats { get; set; } = new();
    /// <summary><c>file</c> (Bytes gleich), <c>isbn</c>, <c>text</c> (MinHash), <c>title</c> (Titel + Autor).</summary>
    public string Reason { get; set; } = string.Empty;
    /// <summary>Geschätzte Text-Ähnlichkeit 0–1 (bei <c>file</c>/<c>isbn</c> 1, bei <c>title</c> 0, wenn kein Text verglichen wurde).</summary>
    public double Similarity { get; set; }
}

public class EbookTagFacetDto
{
    public string Tag { get; set; } = string.Empty;
    public int Count { get; set; }
}

/// <summary>Dateien eines Formats in der gefilterten Menge (0.877.0).</summary>
public class EbookFormatCountDto
{
    public string Format { get; set; } = string.Empty;
    public int Count { get; set; }
}

/// <summary>Sprach-Facette der Übersicht (0.877.0): Sprache des Buchtexts bzw. Zielsprache einer fertigen Übersetzung.</summary>
public class EbookLanguageFacetDto
{
    /// <summary>ISO 639-1; <c>null</c> = Sprache nicht bestimmt (Filterwert <c>unknown</c>).</summary>
    public string? Language { get; set; }
    public int Count { get; set; }
}

/// <summary>Antwort der Übersicht: eine Seite plus Rahmen (Schlagworte, Upload-Stand, Kontingent).</summary>
public class EbookListDto
{
    public List<EbookDto> Items { get; set; } = new();
    /// <summary>Die geöffnete Sammlung (bei <c>?collection=</c>), sonst <c>null</c>.</summary>
    public EbookCollectionDto? Collection { get; set; }
    public int Total { get; set; }
    /// <summary>Bücher zur aktuellen Filterung (0.877.0) — anders als <see cref="Total"/> zählt jede Sammlung mit all ihren
    /// passenden Büchern statt als ein Ordner.</summary>
    public int BookCount { get; set; }
    /// <summary>Dateien dieser Bücher je Format (ohne abgeleitete), häufigste zuerst (0.877.0).</summary>
    public List<EbookFormatCountDto> FileCounts { get; set; } = new();
    public int Page { get; set; }
    public int PageSize { get; set; }
    /// <summary>Schlagworte über ALLE sichtbaren Bücher (unabhängig vom Filter), häufigste zuerst.</summary>
    public List<EbookTagFacetDto> Tags { get; set; } = new();
    /// <summary>Sprachen der sichtbaren Bücher (0.877.0, unabhängig vom Filter), häufigste zuerst; <c>null</c> = unbestimmt.</summary>
    public List<EbookLanguageFacetDto> Languages { get; set; } = new();
    /// <summary>Fertige Übersetzungen der sichtbaren Bücher je Zielsprache (0.877.0) — „mit englischer Übersetzung“.</summary>
    public List<EbookLanguageFacetDto> Translations { get; set; } = new();
    public bool UploadEnabled { get; set; }
    public long QuotaUsedBytes { get; set; }
    /// <summary><c>null</c> = unbegrenzt (Verwalter oder Kontingent 0).</summary>
    public long? QuotaLimitBytes { get; set; }
    public long MaxFileBytes { get; set; }
    /// <summary>Der Aufrufer darf alles verwalten (Admin / <c>ebooks.manage</c>).</summary>
    public bool CanManageAll { get; set; }
    /// <summary>Bibliothek auf dem Server konfiguriert — „Bibliothek einlesen" anbieten (nur Verwalter).</summary>
    public bool CanImportLibrary { get; set; }
}

/// <summary>Filter der Übersicht (Query-String).</summary>
public class EbookQuery
{
    public string? Search { get; set; }
    public string? Tag { get; set; }
    /// <summary>Nur Bücher dieses Autors (Teil des Autorenfelds, 0.796.0) — Klick auf den Namen unter einem Buch.</summary>
    public string? Author { get; set; }
    /// <summary>Nur eigene Uploads.</summary>
    public bool Mine { get; set; }
    /// <summary>Nur Bücher mit erkannten Diagrammen (Brett neben dem Buch).</summary>
    public bool WithDiagrams { get; set; }
    /// <summary>Nur die Bücher dieser Sammlung (0.787.0). Ohne: Sammlungen erscheinen als je EIN Eintrag (Ordner),
    /// außer bei einer Suche — dann stehen die Treffer einzeln da.</summary>
    public int? Collection { get; set; }
    /// <summary>Elo-Spanne (0.822.0): nur Bücher, deren Mindest-Elo (<c>TargetMinElo</c>) in [MinElo, MaxElo] liegt;
    /// mit einer Grenze fallen Bücher ohne Elo heraus.</summary>
    public int? MinElo { get; set; }
    public int? MaxElo { get; set; }
    /// <summary>Sprache des Buchtexts (0.877.0, ISO 639-1); <c>unknown</c> = nicht bestimmt.</summary>
    public string? Language { get; set; }
    /// <summary>Nur Bücher mit fertiger Übersetzung in diese Sprache (0.877.0, z. B. <c>en</c>).</summary>
    public string? Translation { get; set; }
    /// <summary>Nur Bücher, die man in einer dieser Sprachen lesen kann (0.896.0, Komma-Liste, z. B. <c>de,en</c>): Buchsprache
    /// darunter ODER fertige Übersetzung in eine davon. Die Oberfläche schickt per Vorgabe die eigene Sprache + Englisch,
    /// „Alle Sprachen“ lässt es weg. Gilt nicht, sobald <see cref="Language"/> gesetzt ist (eine gewählte Sprache zeigt alle
    /// Bücher dieser Sprache).</summary>
    public string? Readable { get; set; }
    /// <summary><c>title</c> (Vorgabe), <c>newest</c>, <c>recent</c> (zuletzt gelesen zuerst).</summary>
    public string? Sort { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 60;
}

/// <summary>Metadaten + Freigabe beim Anlegen/Ändern; beim PUT wirken nur gesetzte Felder.</summary>
public class EbookMetaDto
{
    [MaxLength(300)] public string? Title { get; set; }
    [MaxLength(300)] public string? Author { get; set; }
    public int? Year { get; set; }
    public List<string>? Tags { get; set; }
    [MaxLength(2000)] public string? Description { get; set; }
    public int? TargetMinElo { get; set; }
    /// <summary>Startmodus des Bretts (view/free/calc/solve/maia); <c>null</c> = unverändert, leer = Standard.</summary>
    [MaxLength(10)] public string? DefaultBoardMode { get; set; }
    /// <summary>Vollständige Liste der freigegebenen Gruppen; <c>null</c> = unverändert. Nicht-Verwalter können nur
    /// ihre eigenen Gruppen (und „Everyone") wählen, anderes wird still verworfen.</summary>
    public List<int>? GroupIds { get; set; }
}

/// <summary>Multipart-Form des Uploads (Datei + Metadaten; Listen als CSV, weil Formulare keine Arrays kennen).</summary>
public class EbookUploadForm
{
    public IFormFile? File { get; set; }
    [MaxLength(300)] public string? Title { get; set; }
    [MaxLength(300)] public string? Author { get; set; }
    public int? Year { get; set; }
    /// <summary>Schlagworte, kommagetrennt.</summary>
    [MaxLength(1000)] public string? Tags { get; set; }
    [MaxLength(2000)] public string? Description { get; set; }
    public int? TargetMinElo { get; set; }
    [MaxLength(10)] public string? DefaultBoardMode { get; set; }
    /// <summary>Gruppen-Ids, kommagetrennt.</summary>
    [MaxLength(500)] public string? GroupIds { get; set; }
    /// <summary>„Trotzdem als neues Buch hochladen“ (0.863.0): ISBN-/Text-/Titelprüfung überspringen; die Byte-Prüfung bleibt.</summary>
    public bool ForceNew { get; set; }
}

/// <summary>Freigabe mehrerer Bücher auf einmal (Übersicht: auswählen → „Sichtbarkeit setzen").</summary>
public class SetEbookGroupsDto
{
    public List<int> EbookIds { get; set; } = new();
    public List<int> GroupIds { get; set; } = new();
}

/// <summary>Eine Gruppe, die der Aufrufer freigeben kann.</summary>
public class EbookGroupOptionDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public bool IsEveryone { get; set; }
}

public class EbookAccessTokenDto
{
    public string Token { get; set; } = string.Empty;
    public DateTime ExpiresAt { get; set; }
}

public class EbookProgressUpdateDto
{
    [Range(1, 100000)] public int Page { get; set; }
    [Range(1, 100000)] public int? PageCount { get; set; }
    [MaxLength(300)] public string? Locator { get; set; }
}

/// <summary>Ergebnis von „Bibliothek einlesen".</summary>
public class EbookLibraryImportResultDto
{
    public bool Configured { get; set; }
    public int FilesSeen { get; set; }
    public int Added { get; set; }
    public int FilesAdded { get; set; }
    public int Skipped { get; set; }
    public int Unreadable { get; set; }
}

/// <summary>Ergebnis von <c>POST /api/admin/ebooks/{id}/reflow</c> (Fließtext-EPUB, 0.802.0).</summary>
public class EbookReflowResultDto
{
    public int EbookId { get; set; }
    /// <summary>Die abgeleitete EPUB-Datei (<c>EbookFile.Id</c>, <c>Derived = true</c>).</summary>
    public int FileId { get; set; }
    public long SizeBytes { get; set; }
    public int Pages { get; set; }
    public int Chapters { get; set; }
    public int Paragraphs { get; set; }
    public int Diagrams { get; set; }
    /// <summary>Diagramme, die jetzt ein Brettbild im EPUB haben (<c>ImageRef</c> + <c>EpubChapter</c>).</summary>
    public int DiagramsLinked { get; set; }
}

public class EbookLibraryStatusDto
{
    public bool Configured { get; set; }
    public bool UploadsEnabled { get; set; }
    public int Imported { get; set; }
    public int CoversPending { get; set; }
    public int DiagramsPending { get; set; }
}

/// <summary>Ein erkanntes Diagramm; Lage als Anteil der Seite (0–1, Ursprung links oben).</summary>
public class EbookDiagramDto
{
    public int Id { get; set; }
    public int Page { get; set; }
    public double X { get; set; }
    public double Y { get; set; }
    public double W { get; set; }
    public double H { get; set; }
    public string Fen { get; set; } = string.Empty;
    public string? Label { get; set; }
    public string? Caption { get; set; }
    public bool SideKnown { get; set; }
    /// <summary>EPUB: Bildpfad im Buch (der Leser findet so das &lt;img&gt;); <see cref="Page"/> = Kapitel. PDF: <c>null</c>.</summary>
    /// <summary>EPUB-Kapitel eines aus dem PDF erkannten, mit dem EPUB verknüpften Diagramms (0.793.0); sonst <c>null</c>.</summary>
    public int? EpubChapter { get; set; }
    public string? ImageRef { get; set; }
    /// <summary>Lösung aus dem Buch (UCI/SAN leerzeichengetrennt, Absatz, Seite) — <c>null</c>, wenn keine gefunden.</summary>
    public string? SolutionUci { get; set; }
    public string? SolutionSan { get; set; }
    public string? SolutionText { get; set; }
    public int? SolutionPage { get; set; }
    /// <summary><c>book</c> / <c>engine</c>.</summary>
    public string? SolutionSource { get; set; }
    /// <summary><c>unchecked</c> / <c>confirmed</c> / <c>doubtful</c> / <c>replaced</c> / <c>engine</c> / <c>nopuzzle</c>.</summary>
    public string SolutionCheck { get; set; } = "unchecked";
    public int? EngineEval { get; set; }
    /// <summary>Modus „Lösen“ wird angeboten (0.975.0, je Antwort gerechnet aus <c>BookSolverLine.ForReader</c>): falsch, wenn die
    /// gespeicherte Linie nicht nachspielbar ist oder der Löser die Verliererseite spielen müsste. Ohne gespeicherte Linie wahr.</summary>
    public bool Solvable { get; set; } = true;
    /// <summary>Der erste Zug von <see cref="SolutionUci"/> gehört dem Gegner (die Linie endet mit seinem Matt gegen die Seite am
    /// Zug): der Leser spielt ihn vor, der Löser hat die andere Farbe als die Seite am Zug.</summary>
    public bool OpponentFirst { get; set; }
    /// <summary>Der Aufrufer hat dieses Diagramm als falsch gemeldet.</summary>
    public bool ReportedByMe { get; set; }
    /// <summary>Meldungen insgesamt — nur für Verwalter gefüllt, sonst 0.</summary>
    public int ReportCount { get; set; }
    /// <summary>Partiensammlungen (0.831.0): zu diesem Diagramm ist eine Partie hinterlegt (Modus „Partie“).</summary>
    public bool HasGame { get; set; }
}

/// <summary>Die Partie zu einem Diagramm (0.831.0): Kopf, Hauptlinie (SAN) und der Halbzug der Diagrammstellung.</summary>
public class EbookGameDto
{
    public int Id { get; set; }
    public string? White { get; set; }
    public string? Black { get; set; }
    public string? Event { get; set; }
    public string? Date { get; set; }
    public string? Result { get; set; }
    public List<string> Moves { get; set; } = [];
    /// <summary>Halbzüge bis zur Diagrammstellung (0 = Ausgangsstellung).</summary>
    public int Ply { get; set; }
    /// <summary>Ausgangsstellung eines Fragments ab Zug N (1.112.0); <c>null</c> = Grundstellung.</summary>
    public string? StartFen { get; set; }
}

/// <summary>Partien eines Buchs setzen (Verwalter, 0.831.0): <see cref="Games"/> mit frei gewähltem <c>Key</c>, dazu die
/// Zuordnung Diagramm → Partie + Halbzug. <see cref="Replace"/> = vorher alle Partien des Buchs entfernen.</summary>
public class EbookGamesImportDto
{
    public bool Replace { get; set; }
    [MaxLength(5000)] public List<EbookGameImportItem> Games { get; set; } = [];
    [MaxLength(20000)] public List<EbookGameLinkItem> Links { get; set; } = [];
}

public class EbookGameImportItem
{
    [Required, MaxLength(60)] public string Key { get; set; } = string.Empty;
    [MaxLength(120)] public string? White { get; set; }
    [MaxLength(120)] public string? Black { get; set; }
    [MaxLength(200)] public string? Event { get; set; }
    [MaxLength(20)] public string? Date { get; set; }
    [MaxLength(10)] public string? Result { get; set; }
    /// <summary>Hauptlinie als SAN, leerzeichengetrennt.</summary>
    [Required] public string Moves { get; set; } = string.Empty;
    [MaxLength(40)] public string? Source { get; set; }
    /// <summary>Ausgangsstellung, wenn die Partie nicht bei Zug 1 beginnt (1.112.0).</summary>
    [MaxLength(100)] public string? StartFen { get; set; }
}

public class EbookGameLinkItem
{
    public int DiagramId { get; set; }
    [Required, MaxLength(60)] public string GameKey { get; set; } = string.Empty;
    public int Ply { get; set; }
}

/// <summary>Ergebnis von <see cref="EbookGamesImportDto"/>.</summary>
public class EbookGamesImportResultDto
{
    public int Games { get; set; }
    public int Linked { get; set; }
    /// <summary>Verknüpfungen, die nicht passten (Diagramm fremd/unbekannt, Partie unbekannt, Halbzug außerhalb).</summary>
    public int Skipped { get; set; }
}

public class EbookDiagramReportRequest
{
    [MaxLength(300)] public string? Note { get; set; }
}

/// <summary>Eine Meldung in der Verwalter-Liste.</summary>
public class EbookDiagramReportDto
{
    public int Id { get; set; }
    public int EbookId { get; set; }
    public string EbookTitle { get; set; } = string.Empty;
    public int DiagramId { get; set; }
    /// <summary>Gibt es das Diagramm noch (nach einer Neuerkennung evtl. nicht)?</summary>
    public bool DiagramExists { get; set; }
    public int Page { get; set; }
    public string Fen { get; set; } = string.Empty;
    public string? Note { get; set; }
    public string? Username { get; set; }
    public string? FontFamily { get; set; }
    public DateTime CreatedAt { get; set; }
}

/// <summary>Antwort von <c>GET /api/ebooks/{id}/diagrams</c>.</summary>
public class EbookDiagramListDto
{
    public string State { get; set; } = "pending";
    public List<EbookDiagramDto> Items { get; set; } = new();
    /// <summary>Die Partie-Erkennung im Buchtext (1.110.0) läuft gerade für dieses Buch — der Leser fragt
    /// <c>GET …/game-links</c>, bis sie fertig ist, und schaltet dann den Modus „Partie“ an den Diagrammen frei.</summary>
    public bool GamesPending { get; set; }
}

/// <summary>Stand der Partie-Erkennung im Buchtext (1.110.0): läuft sie noch, welche Diagramme haben eine Partie.</summary>
public class EbookGameLinksDto
{
    public bool Pending { get; set; }
    public List<int> DiagramIds { get; set; } = new();
}

/// <summary>Ergebnis eines Laufs der Partie-Erkennung (Admin, 1.110.0).</summary>
public class EbookGameScanResultDto
{
    public int EbookId { get; set; }
    /// <summary><c>linked</c>, <c>none</c>, <c>unchanged</c>, <c>manual</c>, <c>no-text</c>, <c>error</c> (gespeicherte Partien bleiben),
    /// <c>changed</c> (die Diagramme änderten sich während des Laufs, nichts gespeichert), <c>not-found</c>.</summary>
    public string? Status { get; set; }
    /// <summary>Grund bei <c>error</c>.</summary>
    public string? Error { get; set; }
    public int Diagrams { get; set; }
    public int TextItems { get; set; }
    public int Games { get; set; }
    public int Linked { get; set; }
    public double Seconds { get; set; }
    public List<EbookGameScanLinkDto> Links { get; set; } = new();
}

public class EbookGameScanLinkDto
{
    public int DiagramId { get; set; }
    public int Page { get; set; }
    public int Ply { get; set; }
    public int Squares { get; set; }
    public string? White { get; set; }
    public string? Black { get; set; }
    public string? Event { get; set; }
    public int Plies { get; set; }
    public string? Source { get; set; }
}

/// <summary>Anonyme Kennung (<c>X-Visitor-Id</c> der App), deren Uploads und Lesestände ins Konto wandern (0.778.0).</summary>
public class ClaimEbookSessionDto
{
    [MaxLength(36)] public string? SessionId { get; set; }
}

/// <summary>Sammlung (0.787.0): Kennung, Name und Zahl der (für den Aufrufer sichtbaren) Bücher darin.</summary>
public class EbookCollectionDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public int BookCount { get; set; }
}

/// <summary>Bücher einer Sammlung zuordnen: <c>CollectionId</c> = bestehende, <c>NewName</c> = neue anlegen, beides leer = aus der
/// Sammlung nehmen.</summary>
public class EbookCollectionAssignDto
{
    public List<int> EbookIds { get; set; } = new();
    public int? CollectionId { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(200)] public string? NewName { get; set; }
    /// <summary>0.861.0: <c>true</c> = zusätzlich zuordnen, die bisherige Sammlung bleibt (Hauptsammlung); <c>false</c> = verschieben.</summary>
    public bool Additional { get; set; }
    /// <summary>0.861.0, nur beim Herausnehmen: nur aus dieser Sammlung nehmen (die anderen bleiben); leer = aus allen.</summary>
    public int? FromCollectionId { get; set; }
}

public class EbookCollectionRenameDto
{
    [System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.MaxLength(200)] public string Name { get; set; } = string.Empty;
}

/// <summary>„Nicht erkanntes Diagramm?“ (0.788.0): Stelle des Doppelklicks + Antwort.</summary>
public class EbookMissedDiagramDto
{
    /// <summary>PDF-Seite; bei EPUB 0 (dann muss <see cref="EpubRef"/> oder <see cref="EpubChapter"/> gesetzt sein).</summary>
    [System.ComponentModel.DataAnnotations.Range(0, 100000)] public int Page { get; set; }
    [System.ComponentModel.DataAnnotations.Range(0.0, 1.0)] public double X { get; set; }
    [System.ComponentModel.DataAnnotations.Range(0.0, 1.0)] public double Y { get; set; }
    /// <summary>EPUB: Bildpfad im Buch (Doppelklick auf ein Bild ohne erkanntes Diagramm).</summary>
    [MaxLength(500)] public string? EpubRef { get; set; }
    /// <summary>EPUB: Kapitel (Spine-href).</summary>
    [MaxLength(500)] public string? EpubChapter { get; set; }
    public bool IsDiagram { get; set; }
    /// <summary>Optionaler Freitext (0.945.0; der Leser schickt keinen).</summary>
    [MaxLength(300)] public string? Note { get; set; }
    /// <summary>Optionale Herkunft (0.945.0), z. B. beim Import einer Buchdurchsicht; ohne = Leser.</summary>
    [MaxLength(40)] public string? Source { get; set; }
}

/// <summary>Eine „fehlendes Diagramm“-Meldung in der Verwalter-Liste (<c>GET /api/admin/ebooks/missed-diagrams</c>, 0.945.0).</summary>
public class EbookMissedDiagramAdminDto
{
    public int Id { get; set; }
    public int EbookId { get; set; }
    public string EbookTitle { get; set; } = string.Empty;
    public int Page { get; set; }
    public double X { get; set; }
    public double Y { get; set; }
    public string? EpubRef { get; set; }
    public string? EpubChapter { get; set; }
    public bool IsDiagram { get; set; }
    public string? Note { get; set; }
    public string? Source { get; set; }
    public int UserId { get; set; }
    public string? Username { get; set; }
    public DateTime CreatedAt { get; set; }
}

/// <summary>„Stellung korrigieren“ (0.798.0): die neue, vollständige FEN des Diagramms.</summary>
public class EbookDiagramPositionDto
{
    [System.ComponentModel.DataAnnotations.Required, MaxLength(100)] public string Fen { get; set; } = string.Empty;
}

/// <summary>Eine Stellungskorrektur in der Prüfliste (<c>GET /api/admin/ebooks/diagram-corrections</c>, 1.151.0) — nur für Verwalter.</summary>
public class EbookDiagramCorrectionDto
{
    public int Id { get; set; }
    public int EbookId { get; set; }
    public string EbookTitle { get; set; } = string.Empty;
    public int DiagramId { get; set; }
    /// <summary>Gibt es das Diagramm noch (nach einer Neuerkennung evtl. nicht)?</summary>
    public bool DiagramExists { get; set; }
    public int Page { get; set; }
    public string OldFen { get; set; } = string.Empty;
    public string NewFen { get; set; } = string.Empty;
    /// <summary>War das Zugrecht vorher bekannt? <c>null</c> = nicht festgehalten (vor 1.151.0).</summary>
    public bool? OldSideKnown { get; set; }
    /// <summary>Wer korrigiert hat; <c>null</c> = Konto gelöscht.</summary>
    public string? Username { get; set; }
    /// <summary><c>null</c> = Hand-Korrektur, <c>revert</c> = Zurücksetzen, sonst Kennung der Massenkorrektur.</summary>
    public string? Reason { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? ReviewedAt { get; set; }
    /// <summary>Wer geprüft hat; <c>null</c> bei gesetztem <see cref="ReviewedAt"/> = von selbst geprüft.</summary>
    public string? ReviewedBy { get; set; }
    public DateTime? RevertedAt { get; set; }
    /// <summary>„Zurücksetzen“ möglich: das Diagramm zeigt noch die Stellung dieser Korrektur.</summary>
    public bool CanRevert { get; set; }
}

public class EbookDiagramCorrectionListDto
{
    public List<EbookDiagramCorrectionDto> Items { get; set; } = new();
    public int Total { get; set; }
    /// <summary>Offene Korrekturen (mit demselben Buchfilter).</summary>
    public int Open { get; set; }
    public int Page { get; set; }
    public int PageSize { get; set; }
}

public class EbookCorrectionReviewedDto
{
    public bool Reviewed { get; set; } = true;
}

/// <summary>Massenkorrektur von Diagrammstellungen (<c>POST /api/admin/ebooks/diagrams/positions</c>, 1.041.0).</summary>
public class EbookBulkPositionsDto
{
    public const int MaxItems = 2000;
    [System.ComponentModel.DataAnnotations.Required, MaxLength(MaxItems)] public List<EbookBulkPositionItemDto> Items { get; set; } = new();
    /// <summary>Kennung im Korrektur-Protokoll (<c>EbookDiagramCorrections.Reason</c>); leer → <c>bulk</c>.</summary>
    [MaxLength(40)] public string? Reason { get; set; }
    /// <summary>Nur berechnen, nichts speichern.</summary>
    public bool DryRun { get; set; }
}

public class EbookBulkPositionItemDto
{
    public int DiagramId { get; set; }
    public string? Fen { get; set; }
    /// <summary>Zugrecht gesichert (z. B. aus dem Buchtext) — wird so übernommen, nicht erzwungen.</summary>
    public bool SideKnown { get; set; }
}

public class EbookBulkPositionsResultDto
{
    public bool DryRun { get; set; }
    public string Reason { get; set; } = string.Empty;
    public int Ok { get; set; }
    public int Invalid { get; set; }
    public int NotFound { get; set; }
    public int Unchanged { get; set; }
    /// <summary>Bücher, deren Lösungsprüfung neu eingereiht wurde (bzw. bei <c>dryRun</c> würde).</summary>
    public List<int> RequeuedBooks { get; set; } = new();
    public List<EbookBulkPositionItemResultDto> Items { get; set; } = new();
}

public class EbookBulkPositionItemResultDto
{
    public int DiagramId { get; set; }
    public int? EbookId { get; set; }
    /// <summary><c>ok</c> | <c>invalid</c> | <c>notfound</c> | <c>unchanged</c>.</summary>
    public string Status { get; set; } = string.Empty;
    public string? OldFen { get; set; }
    public string? NewFen { get; set; }
    public string? Error { get; set; }
}


/// <summary>Wo eine Kurslinie im E-Book steht (<c>GET /api/courses/{bookId}/ebook-refs</c>).</summary>
public class CourseLineEbookRefDto
{
    public int LineId { get; set; }
    public int EbookId { get; set; }
    public string EbookTitle { get; set; } = string.Empty;
    public int DiagramId { get; set; }
    /// <summary>PDF-Seite (EPUB: Kapitel).</summary>
    public int Page { get; set; }
    public string? Label { get; set; }
}

/// <summary>Eingabe „Mit E-Book verknüpfen“: <c>null</c> = das passendste sichtbare Buch selbst suchen.</summary>
public class LinkCourseEbookInputDto
{
    public int? EbookId { get; set; }
}

/// <summary>Ergebnis des Abgleichs Kurs ↔ E-Book.</summary>
public class CourseEbookLinkResultDto
{
    /// <summary><c>null</c>, wenn kein Buch genug Stellungen des Kurses enthält.</summary>
    public int? EbookId { get; set; }
    public string? EbookTitle { get; set; }
    public int Linked { get; set; }
    public int Lines { get; set; }
}

/// <summary>Eröffnungsbaum eines Buchs setzen (0.881.0, <c>PUT /api/admin/ebooks/{id}/tree</c>): <c>[parentIndex, san]</c>-Paare,
/// Eintrag i = Knoten i+1, Knoten 0 = Grundstellung. Gelesen wird derselbe Rumpf (<c>GET /api/ebooks/{id}/tree</c>).</summary>
public class EbookTreeDto
{
    public List<List<System.Text.Json.JsonElement>>? Nodes { get; set; }
}

/// <summary>Eigene Kalkulation an einem Diagramm (<c>GET/PUT /api/ebooks/{id}/diagrams/{diagramId}/calc</c>).</summary>
public class EbookCalcDto
{
    public string Tree { get; set; } = string.Empty;
    /// <summary>Stand des Geräts in ms seit 1970.</summary>
    public long At { get; set; }
    /// <summary>Nur beim Speichern: <see cref="At"/> des Kontostands, auf dem das Gerät aufbaut (0 = das Konto hatte keinen, −1 = nicht
    /// bekannt). Weicht er vom gespeicherten ab, wird zusammengeführt statt ersetzt. Fehlt er (ältere Clients), entscheidet nur
    /// <see cref="At"/>: der jüngere Stand gilt.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public long? Base { get; set; }
    /// <summary>Bäume zu früheren Stellungen des Diagramms (es wurde berichtigt), neben dem aktuellen aufgehoben; fehlt, wenn es keine
    /// gibt. Beim Speichern: solche, die das Gerät noch hat — der Server nimmt sie dazu.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public List<string>? Previous { get; set; }
}

/// <summary>Antwort auf das Speichern: der jetzt gültige Stand im Konto.</summary>
public class EbookCalcSavedDto : EbookCalcDto
{
    /// <summary>Der gültige Stand ist nicht der geschickte (zusammengeführt bzw. der Kontostand blieb) — das Gerät übernimmt <c>Tree</c>.</summary>
    public bool Merged { get; set; }
    /// <summary>Nicht gespeichert: beide Stände zusammen wären zu groß, oder der geschickte ist unlesbar. Der Kontostand bleibt, das Gerät behält seinen.</summary>
    public bool Rejected { get; set; }
}

/// <summary>Antwort je Eintrag von <c>POST /api/ebooks/calc/bulk</c>; <c>Tree</c> nur, wenn das Gerät ihn übernehmen soll.</summary>
public class EbookCalcBulkResultDto
{
    public int DiagramId { get; set; }
    public long At { get; set; }
    public bool Merged { get; set; }
    public bool Rejected { get; set; }
    public string? Tree { get; set; }
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public List<string>? Previous { get; set; }
}

/// <summary>Ein Eintrag für <c>POST /api/ebooks/calc/bulk</c> (ungesicherte Stände vor dem Abmelden).</summary>
public class EbookCalcBulkItemDto : EbookCalcDto
{
    public int DiagramId { get; set; }
}

/// <summary>Ergebnis von „Als Kurs anlegen“ (<c>POST /api/ebooks/{id}/course</c>). Ein zweiter Lauf desselben Nutzers für
/// dasselbe E-Book legt keinen zweiten Kurs an: <c>Status</c> = <c>created</c> (neu), <c>unchanged</c> (Kurs ist aktuell,
/// nichts geschrieben) oder <c>updated</c> (derselbe Kurs, Linien angeglichen — Zahlen in Added/Changed/Removed).</summary>
public class EbookCourseResultDto
{
    public const string Created = "created";
    public const string Unchanged = "unchanged";
    public const string Updated = "updated";

    public int BookId { get; set; }
    public string DisplayName { get; set; } = string.Empty;
    public string Status { get; set; } = Created;
    public int PuzzleCount { get; set; }
    public int Added { get; set; }
    public int Changed { get; set; }
    public int Removed { get; set; }
}
