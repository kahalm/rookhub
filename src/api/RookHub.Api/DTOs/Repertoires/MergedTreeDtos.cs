using System.ComponentModel.DataAnnotations;
using RookHub.Api.Models;

namespace RookHub.Api.DTOs.Repertoires;

/// <summary>Anfrage des Gesamtbaums: „Wie geht es ab dieser Stellung weiter, über alle gewählten Repertoires zusammen?"</summary>
public class MergedTreeRequestDto
{
    /// <summary>Obergrenze für die Id-Listen, weit über jedem echten Bestand.</summary>
    public const int MaxRepertoireIds = 2000;

    [MaxLength(PositionLookupRequestDto.MaxFenLength)]
    public string Fen { get; set; } = string.Empty;

    /// <summary>Trainingsfarbe der Linien: <c>w</c> oder <c>b</c> (nicht die Seite am Zug).</summary>
    public string? Color { get; set; }

    /// <summary>Zusätzlich gewählte Repertoires (geteilte und „Prep: …", die anfangs abgewählt sind).</summary>
    [MaxLength(MaxRepertoireIds)]
    public List<int>? Include { get; set; }

    /// <summary>Abgewählte eigene Repertoires.</summary>
    [MaxLength(MaxRepertoireIds)]
    public List<int>? Exclude { get; set; }

    /// <summary>Genau diese Repertoires; <see cref="Include"/>, <see cref="Exclude"/> und das Schreibziel zählen dann nicht.</summary>
    [MaxLength(MaxRepertoireIds)]
    public List<int>? Only { get; set; }
}

public class MergedTreeResultDto
{
    /// <summary>Kommt die Stellung selbst in der Auswahl vor? Für die Grundstellung immer <c>true</c>.</summary>
    public bool Known { get; set; }
    /// <summary>Züge, die in eine Stellung der Auswahl führen, die meisten Linien zuerst.</summary>
    public List<MergedTreeMoveDto> Moves { get; set; } = new();
    /// <summary>Alle lesbaren Repertoires, auch die abgewählten (für die Auswahlliste), nach Namen.</summary>
    public List<MergedTreeRepertoireDto> Repertoires { get; set; } = new();
}

public class MergedTreeMoveDto
{
    /// <summary>SAN mit Schach- und Mattzeichen.</summary>
    public string San { get; set; } = string.Empty;
    public string Uci { get; set; } = string.Empty;
    /// <summary>Linien mit der Stellung NACH dem Zug, egal über welche Zugfolge. Kann deshalb nach einem Zug größer sein als
    /// davor.</summary>
    public int LineCount { get; set; }
    /// <summary>Keine Linie enthält Stellung und Folgestellung zusammen: der Zug ist nur über eine Zugumstellung bekannt.</summary>
    public bool Transposition { get; set; }
    /// <summary>Die Folgestellung steht nur in Varianten, in keiner Hauptlinie.</summary>
    public bool VariationOnly { get; set; }
    /// <summary>Mindestens eine Linie des Schreibziels der Farbe hat den Zug. Ist das Ziel ein Kurs, zählen nur Linien der
    /// eigenen Datei. Ohne Ziel immer <c>false</c>.</summary>
    public bool Own { get; set; }
    /// <summary>Mindestens eine Linie der eigenen Datei des Schreibziels hat den Zug (nur die lässt sich entfernen).</summary>
    public bool OwnFile { get; set; }
    /// <summary>Herkunft, die meisten Linien zuerst.</summary>
    public List<MergedTreeMoveSourceDto> Repertoires { get; set; } = new();
    /// <summary>Zeichen an diesem Zug aus der angefragten Stellung, je Urteil ein Eintrag.</summary>
    public List<MergedTreeMarkDto> Marks { get; set; } = new();
}

/// <summary>Ein Urteil über einen Zug und die Repertoires, die es so schreiben.</summary>
public class MergedTreeMarkDto
{
    /// <summary>„!“, „?“, „!!“, „??“, „!?“ oder „?!“; sonst <c>null</c>.</summary>
    public string? Sign { get; set; }
    /// <summary>„=“, „∞“, „⩲“, „⩱“, „±“, „∓“, „+−“ oder „−+“; sonst <c>null</c>.</summary>
    public string? Evaluation { get; set; }
    /// <summary>Ids aus <see cref="MergedTreeResultDto.Repertoires"/>, in deren Reihenfolge.</summary>
    public List<int> RepertoireIds { get; set; } = new();
}

public class MergedTreeMoveSourceDto
{
    public int Id { get; set; }
    public int LineCount { get; set; }
    /// <summary>Davon aus der eigenen Datei dieses Repertoires („Ergänzungen“).</summary>
    public int OwnLineCount { get; set; }
    /// <summary>Wie <see cref="MergedTreeMoveDto.Transposition"/>, nur in diesem Repertoire.</summary>
    public bool Transposition { get; set; }
}

public class MergedTreeRepertoireDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    /// <summary><c>true</c> = mit dem Nutzer geteilt, nicht sein eigenes.</summary>
    public bool Shared { get; set; }
    /// <summary><c>true</c> = Vorbereitung auf einen Gegner („Prep: …").</summary>
    public bool Prep { get; set; }
    /// <summary>Schreibziel (<see cref="Repertoire.WriteTarget"/>); bei geteilten immer <c>none</c>.</summary>
    public RepertoireWriteTarget WriteTarget { get; set; }
    /// <summary>Gewählt; das Schreibziel der angefragten Farbe ist es immer.</summary>
    public bool Selected { get; set; }
    /// <summary>Gewählt, aber noch nicht durchsucht: der Stellungsindex wird erst aufgebaut.</summary>
    public bool Pending { get; set; }
    /// <summary>Linien der angefragten Farbe, in deren HAUPTLINIE die angefragte Stellung vorkommt (Grundstellung: alle Linien
    /// der Farbe). 0 bei abgewählten und bei <see cref="Pending"/>. Obergrenze für den Trainer: pausierte und Info-Linien kennt
    /// der Index nicht.</summary>
    public int MainlineCount { get; set; }
}
