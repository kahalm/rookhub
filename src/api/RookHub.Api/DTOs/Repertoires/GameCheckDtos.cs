using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Repertoires;

/// <summary>„Partien prüfen“: welche eigenen Partien gegen welche Repertoires?</summary>
public class GameCheckRequestDto
{
    /// <summary>Partien ab diesem Tag (UTC), einschließlich.</summary>
    public DateOnly From { get; set; }

    /// <summary>Bedenkzeiten: <c>bullet</c>, <c>blitz</c>, <c>rapid</c>, <c>classical</c>, <c>daily</c>, <c>unknown</c> (keine
    /// Angabe, etwa eine Partie am Brett). Leer oder fehlend = alle.</summary>
    [MaxLength(10)]
    public List<string>? Speeds { get; set; }

    /// <summary>Auch Partien der im Profil hinterlegten Konten von Lichess und chess.com holen; gespeichert wird nichts.</summary>
    public bool Online { get; set; }

    /// <summary>Auswahl des Gesamtbaums, siehe <see cref="MergedTreeRequestDto.Include"/>.</summary>
    [MaxLength(MergedTreeRequestDto.MaxRepertoireIds)]
    public List<int>? Include { get; set; }

    /// <inheritdoc cref="MergedTreeRequestDto.Exclude"/>
    [MaxLength(MergedTreeRequestDto.MaxRepertoireIds)]
    public List<int>? Exclude { get; set; }
}

public class GameCheckResultDto
{
    /// <summary>Geprüfte Partien.</summary>
    public int Checked { get; set; }
    /// <summary>Davon ganz im Repertoire.</summary>
    public int InRepertoire { get; set; }
    /// <summary>Mehr Partien im Zeitraum als <c>MaxGames</c>: geprüft sind die jüngsten.</summary>
    public bool Truncated { get; set; }
    /// <summary>Eigene Partien ohne Datum: nie geprüft.</summary>
    public int WithoutDate { get; set; }
    /// <summary>Nicht erkennbar, welche Seite die eigene war, oder die Züge sind nicht lesbar.</summary>
    public int Unreadable { get; set; }
    /// <summary>Partien mit einer Farbe, für die kein gewähltes Repertoire Linien hat.</summary>
    public int WithoutRepertoire { get; set; }
    /// <summary>Gewählte Repertoires, deren Stellungsindex erst aufgebaut wird: das Ergebnis ist unvollständig.</summary>
    public int Pending { get; set; }
    /// <summary>Abruf je Plattform; leer, wenn nicht verlangt.</summary>
    public List<GameCheckOnlineDto> Online { get; set; } = new();
    /// <summary>Die häufigste Stelle zuerst, bei Gleichstand die jüngste.</summary>
    public List<GameCheckSpotDto> Spots { get; set; } = new();
}

public class GameCheckOnlineDto
{
    /// <summary><c>lichess</c> oder <c>chess.com</c>.</summary>
    public string Platform { get; set; } = string.Empty;
    /// <summary><c>ok</c>, <c>noName</c> (im Profil fehlt der Name), <c>notFound</c>, <c>limited</c> (zu viele Anfragen) oder
    /// <c>failed</c>.</summary>
    public string Status { get; set; } = string.Empty;
    /// <summary>Geholte Partien, auch schon gespeicherte.</summary>
    public int Count { get; set; }
    /// <summary>Es gibt ältere Partien im Zeitraum.</summary>
    public bool Truncated { get; set; }
}

/// <summary>Eine Stelle, an der Partien das Repertoire verlassen: Stellung und gespielter Zug.</summary>
public class GameCheckSpotDto
{
    public const string Own = "own";
    public const string Opponent = "opponent";
    public const string End = "end";

    /// <summary><see cref="Own"/> = selbst abgewichen; <see cref="Opponent"/> = der Gegner zog etwas, das im Repertoire fehlt;
    /// <see cref="End"/> = das Repertoire hört an der Stellung auf.</summary>
    public string Kind { get; set; } = string.Empty;
    /// <summary>Eigene Farbe, <c>w</c> oder <c>b</c>.</summary>
    public string Color { get; set; } = string.Empty;
    /// <summary>Stellung vor dem Zug.</summary>
    public string Fen { get; set; } = string.Empty;
    /// <summary>Zugweg der jüngsten Partie bis zur Stellung (SAN).</summary>
    public List<string> Path { get; set; } = new();
    public string San { get; set; } = string.Empty;
    public string Uci { get; set; } = string.Empty;
    /// <summary>Züge des Repertoires an der Stellung, die meisten Linien zuerst; bei <see cref="End"/> leer.</summary>
    public List<GameCheckMoveDto> Expected { get; set; } = new();
    public int Count { get; set; }
    /// <summary>Vom Nutzer ausgeblendet („war Absicht“).</summary>
    public bool Hidden { get; set; }
    /// <summary>Die jüngsten Partien, höchstens <c>MaxGamesPerSpot</c>; alle zählt <see cref="Count"/>.</summary>
    public List<GameCheckGameDto> Games { get; set; } = new();
}

public class GameCheckMoveDto
{
    public string San { get; set; } = string.Empty;
    public string Uci { get; set; } = string.Empty;
    public List<GameCheckRepertoireDto> Repertoires { get; set; } = new();
}

public class GameCheckRepertoireDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
}

public class GameCheckGameDto
{
    /// <summary>Gespeicherte Partie; <c>null</c> = nur geholt, dann mit <see cref="Url"/>.</summary>
    public int? Id { get; set; }
    /// <summary>Adresse der Partie auf ihrer Plattform.</summary>
    public string? Url { get; set; }
    /// <summary>Halbzug der Abweichung in DIESER Partie (1 = erster Zug); bei Zugumstellungen je Partie verschieden.</summary>
    public int Ply { get; set; }
    public string? White { get; set; }
    public string? Black { get; set; }
    public string? Result { get; set; }
    public DateTime PlayedAt { get; set; }
    public string Source { get; set; } = string.Empty;
}

/// <summary>Eine Abweichung ausblenden oder wieder zeigen.</summary>
public class GameCheckHideDto
{
    public string? Color { get; set; }
    [MaxLength(PositionLookupRequestDto.MaxFenLength)]
    public string Fen { get; set; } = string.Empty;
    [RegularExpression("^[a-h][1-8][a-h][1-8][qrbn]?$")]
    public string Uci { get; set; } = string.Empty;
    public bool Hidden { get; set; }
}
