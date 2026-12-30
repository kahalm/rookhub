using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Tactics;

namespace RookHub.Api.Services.Courses;

/// <summary>Was ein Aufrufer von EINER Linie sehen darf (<see cref="OwnGamePuzzles.ViewAsync"/>).</summary>
public enum BookPuzzleView
{
    /// <summary>Nichts (404).</summary>
    None,
    /// <summary>Aufgabe aus einer eigenen Partie ohne Leserecht am Buch: nur die Aufgabe, nichts über ihre Herkunft.</summary>
    TaskOnly,
    /// <summary>Gewöhnliche Linie ohne Leserecht am Buch: wie bisher, ohne interne Kennungen.</summary>
    Linked,
    /// <summary>Leserecht am Buch: alles.</summary>
    Full,
}

/// <summary>
/// Aufgaben aus eigenen Partien — der Kurs „Persönliche Taktiken“ (<see cref="PersonalTacticsCourse"/>) und die Taktik-Ernte
/// (<see cref="TacticHarvestService"/>, <c>tactics-…</c>). Sie tragen in Titel, Kapitel und Kommentar Spieler, Partie und
/// gespielten Zug und sind deshalb einzeln nur zu haben mit Leserecht am Buch (<see cref="BookAccess"/>) oder auf einem Weg, den
/// jemand mit Leserecht bewusst geöffnet hat: Teilen-Link mit Token (<see cref="BookPuzzleShareLinks"/>), Challenge an den
/// Aufrufer, angenommener Woodpecker-Satz, zugeordnetes Tagespuzzle. Auf diesen Wegen kommt die Aufgabe OHNE ihre Herkunft
/// (<see cref="KeepTaskOnly"/>).
/// </summary>
public static class OwnGamePuzzles
{
    private static readonly Regex OwnGameFile = new(@"^(personal-tactics-u\d+|tactics-(u\d+|club-\d+|masters))\.pgn$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    /// <summary>Interne Dateinamen mit Kontonummer (<c>user-u7-….pgn</c>, <c>chessable-u7-….pgn</c>).</summary>
    private static readonly Regex AccountInName = new(@"-u\d+[-.]", RegexOptions.Compiled | RegexOptions.CultureInvariant);

    public static bool Is(BookPuzzle p) => Is(p.Source, p.SourceGame, p.BookFileName);

    public static bool Is(string? source, string? sourceGame, string bookFileName) =>
        source is "tactic-harvest" or PersonalTacticsCourse.LineSource || sourceGame != null || OwnGameFile.IsMatch(bookFileName);

    /// <summary>Darf das Konto die Linie über ihr Buch lesen? Wie <see cref="BookAccess.CanReadPuzzleAsync"/>; eine Aufgabe aus
    /// eigenen Partien, deren Buch es nicht mehr gibt, liest nur ein Admin.</summary>
    public static async Task<bool> CanReadAsync(AppDbContext db, BookPuzzle p, int? userId, bool isAdmin, CancellationToken ct = default) =>
        await BookAccess.CanReadPuzzleAsync(db, p, userId, isAdmin, ct)
        && (isAdmin || !Is(p) || p.BookId != null || await db.Books.AnyAsync(b => b.FileName == p.BookFileName, ct));

    /// <summary>Wie oben, wo nur die Konto-Id bekannt ist (Admin steht an der Kontozeile).</summary>
    public static async Task<bool> CanReadAsync(AppDbContext db, BookPuzzle p, int userId, CancellationToken ct = default) =>
        await CanReadAsync(db, p, userId, await db.AppUsers.AnyAsync(u => u.Id == userId && u.IsAdmin, ct), ct);

    /// <param name="shared">Der Aufrufer kommt mit gültigem Token des Teilen-Links dieser Linie.</param>
    public static async Task<BookPuzzleView> ViewAsync(AppDbContext db, BookPuzzle p, int? userId, bool isAdmin, bool shared, CancellationToken ct = default)
    {
        if (await CanReadAsync(db, p, userId, isAdmin, ct)) return BookPuzzleView.Full;
        if (!Is(p)) return BookPuzzleView.Linked;
        return shared || await WasDailyAsync(db, p.Id, ct) || (userId is int uid && await WasSentToAsync(db, p.Id, uid, ct))
            ? BookPuzzleView.TaskOnly : BookPuzzleView.None;
    }

    private static Task<bool> WasDailyAsync(AppDbContext db, int id, CancellationToken ct) =>
        db.DailyPuzzles.AnyAsync(d => d.BookPuzzleId == id, ct);

    private static async Task<bool> WasSentToAsync(AppDbContext db, int id, int userId, CancellationToken ct) =>
        await db.PuzzleChallenges.AnyAsync(c => c.ToUserId == userId && c.Source == PuzzleSource.Book && c.PuzzleId == id, ct)
        || await db.WoodpeckerSetItems.AnyAsync(i => i.BookPuzzleId == id && i.Plan!.UserId == userId && i.Plan.IsShared, ct);

    /// <summary>Das DTO auf <paramref name="view"/> zuschneiden (nicht für <see cref="BookPuzzleView.None"/>).</summary>
    public static BookPuzzleDto Apply(BookPuzzleDto dto, BookPuzzleView view)
    {
        if (view == BookPuzzleView.TaskOnly) KeepTaskOnly(dto);
        else if (view == BookPuzzleView.Linked) HideOrigin(dto);
        return dto;
    }

    /// <summary>Ohne Leserecht am Buch nie: der Verweis auf die Partie, „Warum diese Aufgabe“ und Kennungen mit Kontonummer.</summary>
    public static void HideOrigin(BookPuzzleDto dto)
    {
        dto.SourceGame = null;
        dto.Why = null;
        if (!AccountInName.IsMatch(dto.BookFileName)) return;
        dto.LineId = "";
        dto.BookFileName = "";
    }

    /// <summary>Nur die Aufgabe selbst: Stellung, Züge, Wertung. Alles, was Spieler, Partie, Kurs oder Datei nennt, bleibt weg —
    /// auch Tipps und Zugkommentare, die auf die Partie Bezug nehmen können.</summary>
    public static void KeepTaskOnly(BookPuzzleDto dto)
    {
        HideOrigin(dto);
        dto.LineId = "";
        dto.BookFileName = "";
        dto.BookTitle = null;
        dto.Round = "";
        dto.Title = null;
        dto.Chapter = null;
        dto.Comment = null;
        dto.MoveComments = null;
        dto.Tags = null;
        dto.Difficulty = null;
        dto.Hints = null;
    }
}

/// <summary>
/// Teilen-Link einer einzelnen Aufgabe: <c>/puzzles/book/{id}-{token}</c>. Das Token ist ein HMAC über die Id mit einem
/// eigenen Schlüssel (<see cref="JwtTokens.DerivedKey"/>) — keine Tabelle, nicht erratbar, je Aufgabe immer dasselbe (derselbe Link, egal wie oft geteilt wird).
/// Einzeln widerrufen lässt sich ein Link so nicht; er endet mit der Aufgabe.
/// </summary>
public sealed class BookPuzzleShareLinks(IConfiguration config)
{
    private const string Purpose = "RookHub.BookPuzzle.Share.v1";
    private readonly byte[] _key = JwtTokens.DerivedKey(config, Purpose);

    public string TokenFor(int id) => WebEncoders.Base64UrlEncode(HMACSHA256.HashData(_key,
        Encoding.UTF8.GetBytes(id.ToString(CultureInfo.InvariantCulture))).AsSpan(0, 16));

    public bool IsValid(int id, string? token) => token is { Length: > 0 and <= 64 }
        && CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(TokenFor(id)), Encoding.UTF8.GetBytes(token));

    /// <summary>Letzter Teil der Adresse: <c>42</c> oder <c>42-token</c> (das Token selbst darf Bindestriche tragen).</summary>
    public static (int Id, string? Token)? ParseRef(string value)
    {
        var dash = value.IndexOf('-');
        var number = dash < 0 ? value : value[..dash];
        return int.TryParse(number, NumberStyles.None, CultureInfo.InvariantCulture, out var id)
            ? (id, dash < 0 ? null : value[(dash + 1)..]) : null;
    }
}
