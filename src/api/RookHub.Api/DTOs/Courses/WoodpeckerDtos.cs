using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Courses;

/// <summary>Neues Woodpecker-Training, Start optional rückdatiert. Genau eine Art: <see cref="BookIds"/> = „4 Wochen sammeln“
/// (Kurse in der gewünschten Reihenfolge), <see cref="Sources"/> = „Fester Satz“.</summary>
public class CreateWoodpeckerPlanDto
{
    [MaxLength(50)]
    public List<int> BookIds { get; set; } = new();

    /// <summary>„Fester Satz“: ganze Kurse und/oder Kapitel; der Satz ist genau diese Auswahl.</summary>
    [MaxLength(50)]
    public List<WoodpeckerSourceDto>? Sources { get; set; }

    /// <summary>Eigene Sammlung erneut starten (fester Satz aus ihren spielbaren Aufgaben).</summary>
    public int? CollectionId { get; set; }

    /// <summary>Name des festen Satzes und seiner Sammlung; leer = Kursnamen.</summary>
    [MaxLength(200)]
    public string? Name { get; set; }

    /// <summary>Beginn von Zyklus 1 (UTC); leer = jetzt. Darf in der Vergangenheit liegen, nicht in der Zukunft.</summary>
    public DateTime? StartedAt { get; set; }

    /// <summary>Das bisherige nicht archivierte Training in derselben Transaktion archivieren (0.958.0). Ohne das →
    /// 409, solange eins existiert: je Nutzer gibt es höchstens EIN aktives Training.</summary>
    public bool ArchiveCurrent { get; set; }
}

/// <summary>Teil eines festen Satzes: ein ganzer Kurs oder einzelne Kapitel daraus.</summary>
public class WoodpeckerSourceDto
{
    public int BookId { get; set; }
    /// <summary>Kapitelnamen wie in <c>GET /api/courses/{id}/chapters</c> („“ = ohne Kapitel); <c>null</c> = der ganze Kurs.</summary>
    [MaxLength(2000)]
    public List<string>? Chapters { get; set; }
}

/// <summary>Beginn des laufenden Zyklus verschieben (rückdatieren).</summary>
public class UpdateWoodpeckerStartDto
{
    [Required]
    public DateTime StartedAt { get; set; }
}

/// <summary>Laufenden Zyklus verlängern (1.007.0): Frist = max(jetzt, bisherige Frist) + <see cref="Days"/>.</summary>
public class ExtendWoodpeckerCycleDto
{
    [Range(1, 28)]
    public int Days { get; set; }
}

/// <summary>Start des nächsten Zyklus; der Rumpf darf fehlen (ältere Clients).</summary>
public class StartWoodpeckerCycleDto
{
    /// <summary>Mit vertauschten Farben; <c>null</c> = Vorbelegung des Trainings (<see cref="WoodpeckerPlanDto.NextSwapColors"/>).</summary>
    public bool? SwapColors { get; set; }
}

/// <summary>Einstellung „jeden zweiten Zyklus mit vertauschten Farben“.</summary>
public class UpdateWoodpeckerSwapDto
{
    public bool EverySecond { get; set; }
}

public class RecordWoodpeckerAttemptDto
{
    public int BookPuzzleId { get; set; }
    public bool Solved { get; set; }
    public int TimeSeconds { get; set; }
    /// <summary>Höchste aufgedeckte Tipp-Stufe (0–3); geklemmt über <c>AttemptRecording</c>, fehlt = 0.</summary>
    public int HintsUsed { get; set; }
    /// <summary>Zyklus, in dem die Aufgabe gestellt wurde. Passt er nicht (mehr) zum laufenden → 409: ein verspätet
    /// nachgesendeter Versuch darf nicht im nächsten Zyklus zählen. Fehlt bei älteren Clients = ungeprüft.</summary>
    public int? Cycle { get; set; }
}

/// <summary>„Ab hier gelöst“ setzen bzw. löschen (1.114.0), dazu die Wertung des gerade offenen Versuchs.</summary>
public class SetWoodpeckerSolvePointDto
{
    /// <summary>Halbzüge ab Linienbeginn (nach einem eigenen Zug oder die ganze Linie); <c>null</c> = Standard des Buchs.</summary>
    public int? MoveCount { get; set; }
    /// <summary>Der gescheiterte Versuch der offenen Aufgabe; fehlt, wenn er gelöst war.</summary>
    public WoodpeckerOpenAttemptDto? Attempt { get; set; }
}

/// <summary>Stand nach „Ab hier gelöst“: der Plan und wie der Versuch im laufenden Zyklus jetzt zählt.</summary>
public class WoodpeckerSolvePointResultDto
{
    public WoodpeckerPlanDto Plan { get; set; } = new();
    public bool AttemptSolved { get; set; }
}

/// <summary>Der in diesem Durchgang gemeldete, GESCHEITERTE Versuch. <see cref="Cycle"/>, <see cref="TimeSeconds"/> und
/// <see cref="HintsUsed"/> wie gemeldet: nur ein dazu passender Versuch wird angefasst (nicht der eines anderen Geräts).</summary>
public class WoodpeckerOpenAttemptDto
{
    public int Cycle { get; set; }
    public int TimeSeconds { get; set; }
    public int HintsUsed { get; set; }
    /// <summary>Der Fehler lag nach dem jetzt gültigen Punkt → zählt als gelöst, mit Zeit und Tipps bis zum Punkt.</summary>
    public bool Solved { get; set; }
    public int SolvedSeconds { get; set; }
    public int SolvedHints { get; set; }
}

public class WoodpeckerBookDto
{
    public int BookId { get; set; }
    public string DisplayName { get; set; } = "";
    /// <summary>Lösbare Aufgaben (ohne Erklärlinien).</summary>
    public int PuzzleCount { get; set; }
}

public class WoodpeckerCycleDto
{
    public int Number { get; set; }
    /// <summary>Zieldauer; <c>null</c> = keine (Zyklus 1 eines festen Satzes).</summary>
    public int? TargetDays { get; set; }
    public DateTime StartedAt { get; set; }
    /// <summary>Gültige Frist: die verlängerte (<see cref="ExtendedUntil"/>), sonst Beginn + <see cref="TargetDays"/>;
    /// <c>null</c> = keine Frist.</summary>
    public DateTime? Deadline { get; set; }
    /// <summary>Davon im Archiv verbracht (zählt nicht als Dauer); nur Zyklus 1 eines festen Satzes.</summary>
    public int PausedSeconds { get; set; }
    /// <summary>Verlängert bis (1.007.0); <c>null</c> = Frist aus dem Buch. <see cref="TargetDays"/> bleibt die Buchzahl.</summary>
    public DateTime? ExtendedUntil { get; set; }
    public DateTime? FinishedAt { get; set; }
    /// <summary>Mit vertauschten Farben gestartet: der Löser spiegelt die Aufgaben dieses Zyklus.</summary>
    public bool ColorsSwapped { get; set; }
    /// <summary>In diesem Zyklus bearbeitete Aufgaben.</summary>
    public int Attempted { get; set; }
    public int Solved { get; set; }
    /// <summary>Summe der Lösezeiten in diesem Zyklus.</summary>
    public int TimeSeconds { get; set; }
    /// <summary>Versuche dieses Zyklus mit mindestens einem Tipp (gelöst oder nicht).</summary>
    public int Hinted { get; set; }
    /// <summary>Davon gelöst — zählen in <see cref="Solved"/> mit; „sauber gelöst“ = <see cref="Solved"/> − dieser Wert.</summary>
    public int SolvedWithHint { get; set; }
}

public class WoodpeckerPlanDto
{
    /// <summary>Wiederholungen des fertigen Trainings, älteste zuerst (ohne Vergleiche).</summary>
    public List<WoodpeckerRecapDto> Recaps { get; set; } = new();
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    public DateTime? CompletedAt { get; set; }
    /// <summary>Archiviert am (0.958.0); <c>null</c> = aktiv. Archiviert → <see cref="Status"/> = <c>archived</c>.</summary>
    public DateTime? ArchivedAt { get; set; }
    public List<WoodpeckerBookDto> Books { get; set; } = new();
    /// <summary><c>collect</c> = „4 Wochen sammeln“, <c>fixed</c> = „Fester Satz“ (Zyklus 1 ohne Frist).</summary>
    public string Mode { get; set; } = "collect";
    /// <summary>Aus einer Einladung: Aufgaben auch ohne Kurszugang — Links nur auf die einzelne Aufgabe, nie in den Kurs.</summary>
    public bool IsShared { get; set; }

    /// <summary>Verknüpft mit einer Herausforderung, an der noch jemand teilnimmt: die Zeiten werden verglichen, der Löser
    /// bietet im Zyklus kein „Uhr auf 0 setzen“ an.</summary>
    public bool InChallenge { get; set; }
    /// <summary>Zieltage des nächsten Zyklus; in Zyklus 1 eines festen Satzes so, als endete er jetzt. <c>null</c> = keiner mehr.</summary>
    public int? NextTargetDays { get; set; }
    /// <summary>Einstellung: jeden zweiten Zyklus (2, 4, 6) mit vertauschten Farben vorschlagen.</summary>
    public bool SwapEverySecond { get; set; }
    /// <summary>Vorbelegung des Schalters für den nächsten Zyklus; ohne nächsten Zyklus <c>false</c>.</summary>
    public bool NextSwapColors { get; set; }
    /// <summary>Größe des Satzes (beim Sammeln in Zyklus 1 wachsend; fester Satz: von Anfang an ganz).</summary>
    public int SetSize { get; set; }
    /// <summary>Lösbare Aufgaben aller Kurse zusammen; fester Satz: Größe beim Anlegen.</summary>
    public int AvailableCount { get; set; }
    public int CurrentCycle { get; set; }
    public int MaxCycles { get; set; }
    /// <summary><c>solving</c> (Zyklus läuft), <c>break</c> (Pause, nächster Zyklus ab <see cref="NextCycleAt"/>),
    /// <c>ready</c> (nächster Zyklus kann starten), <c>completed</c>; <c>archived</c> (0.958.0) geht allem vor — ein
    /// archiviertes Training läuft nie, auch wenn es mitten im Zyklus abgelegt wurde.</summary>
    public string Status { get; set; } = "solving";
    public DateTime? NextCycleAt { get; set; }
    /// <summary>Heute im LAUFENDEN Zyklus bearbeitete Aufgaben (gewertete Erstversuche seit der lokalen Mitternacht des
    /// Betrachters, <c>?utcOffsetMinutes=</c>; ohne Angabe der UTC-Tag) — Grundlage der Tagesziel-Anzeige auf
    /// Dashboard-Kachel und im Löser-Kopf (0.993.0), ohne den teuren <c>/stats</c>-Abruf.</summary>
    public int TodayAttempted { get; set; }
    /// <summary>Frist des laufenden Zyklus um, Zyklus aber nicht fertig (1.007.0): die App fragt „verlängern
    /// (<c>POST extend</c>) oder abschließen (<c>POST finish-cycle</c>)?“. Bis zur Entscheidung läuft der Zyklus weiter
    /// (<see cref="Status"/> bleibt <c>solving</c>), Versuche zählen. Zyklus 1 erst mit mindestens einer Aufgabe im Satz.</summary>
    public bool DeadlinePassed { get; set; }
    /// <summary>Vorgeschlagene Verlängerung in Tagen (<c>WoodpeckerRules.SuggestExtensionDays</c>); nur bei
    /// <see cref="DeadlinePassed"/>, sonst <c>null</c>.</summary>
    public int? SuggestedExtensionDays { get; set; }
    public List<WoodpeckerCycleDto> Cycles { get; set; } = new();
}

/// <summary>
/// Ausführliche Statistik eines Trainings (<c>GET /api/woodpecker/{id}/stats</c>, 0.957.0). Kern ist der Vergleich auf
/// DENSELBEN Aufgaben: der laufende Zyklus gegen jeden früheren, verbunden über <c>BookPuzzleId</c> — nicht die
/// Zyklus-Summen (Zyklus 1 hat den ganzen Satz, der laufende erst einen Teil). Gerechnet in
/// <c>WoodpeckerStatsCalculator</c>; Formeln in <c>docs/api/woodpecker.md</c>.
/// </summary>
public class WoodpeckerStatsDto
{
    public int PlanId { get; set; }
    public int CurrentCycle { get; set; }
    public int SetSize { get; set; }
    /// <summary>Eine Zeile je Zyklus (aufsteigend, der laufende zuletzt).</summary>
    public List<WoodpeckerStatsCycleDto> Cycles { get; set; } = new();
    /// <summary>Wechsel je Aufgabe gegenüber dem direkten Vorzyklus; <c>null</c> in Zyklus 1 oder ohne gemeinsame Aufgabe.</summary>
    public WoodpeckerChangesDto? Changes { get; set; }
    /// <summary>Hochrechnung aus dem Vergleich mit dem Vorzyklus; <c>null</c> in Zyklus 1 oder mit weniger als
    /// <c>WoodpeckerStatsCalculator.MinForecastSample</c> gemeinsamen Aufgaben.</summary>
    public WoodpeckerForecastDto? Forecast { get; set; }
    /// <summary>Laufender Zyklus je lokalem Kalendertag (Zeitzone über <c>?utcOffsetMinutes=</c>), aufsteigend.</summary>
    public List<WoodpeckerStatsDayDto> Days { get; set; } = new();
    /// <summary>Die langsamsten Aufgaben des laufenden Zyklus (höchstens <c>TroubleLimit</c>), längste zuerst.</summary>
    public List<WoodpeckerTroubleDto> Slowest { get; set; } = new();
    /// <summary>Ab hier wird <c>HintsUsed</c> verlässlich gespeichert (Stichtag, <c>WoodpeckerStatsCalculator.HintsTrackedSince</c>);
    /// ältere Versuche stehen auf 0 und zählen in keiner Tipp-Auswertung.</summary>
    public DateTime HintsTrackedSince { get; set; }
    /// <summary>Tipp-Stufen des laufenden Zyklus (nur Versuche ab dem Stichtag).</summary>
    public WoodpeckerHintBreakdownDto Hints { get; set; } = new();
    /// <summary>Tipps auf denselben Aufgaben gegen den Vorzyklus — nur Aufgaben, deren BEIDE Versuche ab dem Stichtag liegen;
    /// <c>null</c> in Zyklus 1 oder ohne solche Aufgabe.</summary>
    public WoodpeckerHintChangesDto? HintChanges { get; set; }
    /// <summary>Lösezeit je Aufgabe in Stufen (schnell/mittel/lang) im laufenden Zyklus, alle Versuche.</summary>
    public WoodpeckerTimeBucketsDto TimeBuckets { get; set; } = new();
    /// <summary>Zeitstufen auf denselben Aufgaben in JEDEM Zyklus (aufsteigend, der laufende zuletzt): Grundmenge = die im
    /// laufenden Zyklus bearbeiteten Aufgaben, je Zyklus deren damalige Zeiten, ohne Versuch dort = <c>Missing</c>.
    /// Leer in Zyklus 1 oder ohne Versuch im laufenden Zyklus (<c>WoodpeckerStatsCalculator.SameBuckets</c>).</summary>
    public List<WoodpeckerCycleBucketsDto> SameBucketsByCycle { get; set; } = new();
    /// <summary>Aufgaben mit Versuchen in mindestens zwei Zyklen, in keinem gelöst (Anzahl gesamt).</summary>
    public int AlwaysMissedCount { get; set; }
    /// <summary>Davon höchstens <c>TroubleLimit</c> zum Ansehen.</summary>
    public List<WoodpeckerTroubleDto> AlwaysMissed { get; set; } = new();
}

public class WoodpeckerStatsCycleDto
{
    public int Number { get; set; }
    /// <summary><c>null</c> = ohne Frist (Zyklus 1 eines festen Satzes).</summary>
    public int? TargetDays { get; set; }
    public DateTime StartedAt { get; set; }
    public DateTime? FinishedAt { get; set; }
    public int Attempted { get; set; }
    public int Solved { get; set; }
    /// <summary>Gelöst ohne Tipp (gelöst mit Tipp bleibt gelöst, ist hier nur getrennt).</summary>
    public int SolvedClean { get; set; }
    public int Hinted { get; set; }
    public int TimeSeconds { get; set; }
    /// <summary>Quote in Prozentpunkten (0–100); <c>null</c> ohne Versuch.</summary>
    public double? RatePct { get; set; }
    /// <summary>Ø Lösezeit je Aufgabe (Sekunden); <c>null</c> ohne Versuch.</summary>
    public double? AvgSeconds { get; set; }
    /// <summary>Tage vom Beginn bis zum Ende (laufender Zyklus: bis jetzt).</summary>
    public double DaysUsed { get; set; }
    /// <summary>Versuche ab dem Tipp-Stichtag (nur deren Tipp-Zahl ist belastbar).</summary>
    public int HintsTrackedCount { get; set; }
    /// <summary>Nur frühere Zyklen: dieselben Aufgaben wie im laufenden Zyklus (Schnittmenge). <c>null</c> beim laufenden.</summary>
    public WoodpeckerOverlapDto? SameAsNow { get; set; }
}

/// <summary>Laufender Zyklus N gegen einen früheren Zyklus k auf den Aufgaben, die in BEIDEN einen Versuch haben.</summary>
public class WoodpeckerOverlapDto
{
    public int Cycle { get; set; }
    public int Count { get; set; }
    public int SecondsNow { get; set; }
    public int SecondsThen { get; set; }
    public int SolvedNow { get; set; }
    public int SolvedThen { get; set; }
    public int HintedNow { get; set; }
    public int HintedThen { get; set; }
    /// <summary>Quoten in Prozentpunkten; <c>null</c> ohne gemeinsame Aufgabe.</summary>
    public double? RatePctNow { get; set; }
    public double? RatePctThen { get; set; }
    /// <summary>Anteil der damaligen Zeit: <c>SecondsNow / SecondsThen</c> (0,5 = halbe Zeit); <c>null</c>, wenn damals 0 s.</summary>
    public double? TimeRatio { get; set; }
    /// <summary>Wie viel schneller: <c>SecondsThen / SecondsNow</c> (2,0 = doppelt so schnell); <c>null</c>, wenn jetzt 0 s.</summary>
    public double? SpeedFactor { get; set; }
}

/// <summary>Je gemeinsamer Aufgabe: was sich gegenüber dem Vorzyklus geändert hat.</summary>
public class WoodpeckerChangesDto
{
    public int Cycle { get; set; }
    /// <summary>Damals verfehlt, jetzt gelöst.</summary>
    public int Improved { get; set; }
    /// <summary>Damals gelöst, jetzt verfehlt.</summary>
    public int Worsened { get; set; }
    public int BothSolved { get; set; }
    public int BothMissed { get; set; }
    public int Faster { get; set; }
    public int Slower { get; set; }
    public int SameTime { get; set; }
    /// <summary>Mindestens <c>WoodpeckerStatsCalculator.BigChangeSeconds</c> schneller bzw. langsamer als damals.</summary>
    public int MuchFaster { get; set; }
    public int MuchSlower { get; set; }
    /// <summary>Summe der gesparten Sekunden über die schnelleren Aufgaben bzw. der verlorenen über die langsameren.</summary>
    public int SavedSeconds { get; set; }
    public int LostSeconds { get; set; }
    /// <summary>Zeitstufen auf denselben Aufgaben: jetzt und damals (nur gegen den Vorzyklus; die Oberfläche zeigt seit
    /// 04.12.2026 <c>WoodpeckerStatsDto.SameBucketsByCycle</c> über alle Zyklen).</summary>
    public WoodpeckerTimeBucketsDto BucketsNow { get; set; } = new();
    public WoodpeckerTimeBucketsDto BucketsThen { get; set; } = new();
}

/// <summary>Lösezeit je Aufgabe: schnell (&lt; <c>FastSeconds</c>), mittel, lang (&gt; <c>SlowSeconds</c>).</summary>
public class WoodpeckerTimeBucketsDto
{
    public int Fast { get; set; }
    public int Medium { get; set; }
    public int Slow { get; set; }
}

/// <summary>Zeitstufen eines Zyklus auf der Grundmenge des laufenden Zyklus; <see cref="Missing"/> = dort ohne Versuch.</summary>
public class WoodpeckerCycleBucketsDto : WoodpeckerTimeBucketsDto
{
    public int Cycle { get; set; }
    public int Missing { get; set; }
}

/// <summary>Tipp-Stufen des laufenden Zyklus — nur Versuche ab dem Stichtag (<see cref="Tracked"/>).</summary>
public class WoodpeckerHintBreakdownDto
{
    /// <summary>Versuche ab dem Stichtag (Grundlage dieser Zahlen).</summary>
    public int Tracked { get; set; }
    /// <summary>Versuche vor dem Stichtag (Tipp-Zahl unbekannt, nicht mitgezählt).</summary>
    public int Untracked { get; set; }
    public int SolvedNoHint { get; set; }
    public int SolvedHint1 { get; set; }
    public int SolvedHint2 { get; set; }
    public int SolvedHint3 { get; set; }
    public int MissedNoHint { get; set; }
    public int MissedWithHint { get; set; }
}

/// <summary>Tipps je gemeinsamer Aufgabe gegen den Vorzyklus (beide Versuche ab dem Stichtag).</summary>
public class WoodpeckerHintChangesDto
{
    public int Cycle { get; set; }
    public int Count { get; set; }
    public int More { get; set; }
    public int Fewer { get; set; }
    public int Same { get; set; }
    /// <summary>Summe der Tipp-Stufen (0–3 je Aufgabe) jetzt bzw. damals.</summary>
    public int SumNow { get; set; }
    public int SumThen { get; set; }
}

/// <summary>Hochrechnung aus dem Vergleich: r = Zeit jetzt / Zeit damals auf denselben Aufgaben (Vorzyklus).</summary>
public class WoodpeckerForecastDto
{
    public int BasisCycle { get; set; }
    /// <summary>Gemeinsame Aufgaben, auf denen r beruht.</summary>
    public int Sample { get; set; }
    public double TimeRatio { get; set; }
    /// <summary>Gesamtzeit des Vorzyklus über alle seine Aufgaben.</summary>
    public int BasisTotalSeconds { get; set; }
    /// <summary>Bisher im laufenden Zyklus gebraucht.</summary>
    public int SpentSeconds { get; set; }
    /// <summary>Noch offene Aufgaben des Satzes im laufenden Zyklus.</summary>
    public int OpenCount { get; set; }
    /// <summary>Rest ≈ r × Zeit des Vorzyklus auf den offenen Aufgaben (+ Ø jetzt × offene ohne Vorzyklus-Versuch).</summary>
    public int RemainingSeconds { get; set; }
    /// <summary>Voraussichtliche Gesamt-Lösezeit des Zyklus = bisher + Rest.</summary>
    public int ProjectedTotalSeconds { get; set; }
    /// <summary>Buchziel: halbe Zeit (0,5).</summary>
    public double GoalRatio { get; set; }
    public bool GoalReached { get; set; }
}

public class WoodpeckerStatsDayDto
{
    /// <summary>Lokales Datum <c>yyyy-MM-dd</c>.</summary>
    public string Date { get; set; } = "";
    public int Attempted { get; set; }
    public int Solved { get; set; }
    public int TimeSeconds { get; set; }
}

/// <summary>Eine Aufgabe zum Ansehen — nur Bezeichnung und Zahlen, nie Stellung oder Lösung.</summary>
public class WoodpeckerTroubleDto
{
    public int BookPuzzleId { get; set; }
    public int BookId { get; set; }
    /// <summary>Titel der Aufgabe, sonst Kapitel; leer, wenn beides fehlt oder die Aufgabe aus eigenen Partien des Absenders
    /// eines geteilten Satzes stammt.</summary>
    public string Label { get; set; } = "";
    /// <summary>Zeit im laufenden Zyklus; <c>null</c>, wenn dort noch nicht bearbeitet.</summary>
    public int? SecondsNow { get; set; }
    /// <summary>Zeit im Vorzyklus; <c>null</c> ohne Versuch dort.</summary>
    public int? SecondsPrev { get; set; }
    public bool? SolvedNow { get; set; }
    /// <summary>In wie vielen Zyklen bearbeitet (Sorgenkinder „immer verfehlt“).</summary>
    public int Cycles { get; set; }
}

public class WoodpeckerNextDto
{
    /// <summary>Nächste Aufgabe; <c>null</c>, wenn der Zyklus erledigt ist oder keine Aufgabe mehr übrig.</summary>
    public BookPuzzleDto? Puzzle { get; set; }
    /// <summary>Eigene Angabe „Ab hier gelöst“ zu <see cref="Puzzle"/> in Halbzügen (1.114.0); <c>null</c> = keine.</summary>
    public int? SolvePoint { get; set; }
    /// <summary>Keine Aufgabe, obwohl der Zyklus noch läuft: die offenen gehören zu Kursen ohne Zugang (R3-003).</summary>
    public bool Resting { get; set; }
    public WoodpeckerPlanDto Plan { get; set; } = new();
}

/// <summary>Eine Recap-Runde; die Vergleiche füllt nur <c>GET /api/woodpecker/{id}/recaps</c>.</summary>
public class WoodpeckerRecapDto
{
    public int Id { get; set; }
    public int Number { get; set; }
    public DateTime StartedAt { get; set; }
    public DateTime? FinishedAt { get; set; }
    public int Attempted { get; set; }
    public int Solved { get; set; }
    public int TimeSeconds { get; set; }
    public WoodpeckerCompareDto? VersusCycle { get; set; }
    public WoodpeckerCompareDto? VersusPrevious { get; set; }
}

/// <summary>Zwei Stände auf denselben <see cref="Count"/> Aufgaben.</summary>
public class WoodpeckerCompareDto
{
    public int Count { get; set; }
    public int Solved { get; set; }
    public int ThenSolved { get; set; }
    public int TimeSeconds { get; set; }
    public int ThenTimeSeconds { get; set; }
}

/// <summary>Sammlung speichern: aus einer Auswahl ODER aus dem fertigen Satz eines Trainings.</summary>
public class CreateWoodpeckerCollectionDto
{
    [MaxLength(200)]
    public string? Name { get; set; }
    [MaxLength(50)]
    public List<WoodpeckerSourceDto>? Sources { get; set; }
    public int? PlanId { get; set; }
}

public class RenameWoodpeckerCollectionDto
{
    [Required, MaxLength(200)]
    public string Name { get; set; } = "";
}

/// <summary><see cref="Playable"/> = gerade spielbar (Kurs offen oder Sammlung aus einer Einladung); herausfordern geht nur mit
/// <see cref="CanShare"/>: eigener Zugang zu JEDER Aufgabe.</summary>
public class WoodpeckerCollectionDto
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    public int Count { get; set; }
    public int Playable { get; set; }
    public bool CanShare { get; set; }
}

public class InviteWoodpeckerDto
{
    /// <summary>Sehen alle Eingeladenen.</summary>
    [Required, MaxLength(100)]
    public string Title { get; set; } = "";
    [Required, MinLength(1), MaxLength(50)]
    public List<int> UserIds { get; set; } = new();
}

public class WoodpeckerInviteResultDto
{
    public int Sent { get; set; }
    public int Skipped { get; set; }
}

public class WoodpeckerChallengesDto
{
    public List<WoodpeckerInviteDto> Invites { get; set; } = new();
    public List<WoodpeckerRunningDto> Running { get; set; } = new();
}

/// <summary>Einladung — vor der Annahme nur Titel, Absender und Anzahl.</summary>
public class WoodpeckerInviteDto
{
    public int Id { get; set; }
    public string Title { get; set; } = "";
    public string FromUsername { get; set; } = "";
    public int Count { get; set; }
}

public class WoodpeckerRunningDto
{
    public int Id { get; set; }
    public string Title { get; set; } = "";
    public bool IsOwner { get; set; }
    public int Members { get; set; }
}

public class WoodpeckerChallengeDetailDto
{
    public int Id { get; set; }
    public string Title { get; set; } = "";
    /// <summary>Noch offene Einladungen — nur für den Absender.</summary>
    public List<string> Pending { get; set; } = new();
    /// <summary>Ich zuerst, dann nach Annahme.</summary>
    public List<WoodpeckerChallengeMemberDto> Members { get; set; } = new();
}

public class WoodpeckerChallengeMemberDto
{
    public string Username { get; set; } = "";
    public bool IsMe { get; set; }
    /// <summary>Leer = kein Training.</summary>
    public List<WoodpeckerMemberCycleDto> Cycles { get; set; } = new();
}

public class WoodpeckerMemberCycleDto
{
    public int Number { get; set; }
    public int Attempted { get; set; }
    public int Total { get; set; }
    public bool Finished { get; set; }
    public int Solved { get; set; }
    public int TimeSeconds { get; set; }
    /// <summary>Nur gemeinsam bearbeitete Aufgaben; <c>then</c> = ich.</summary>
    public WoodpeckerCompareDto? VersusMe { get; set; }
}
