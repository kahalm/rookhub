using Microsoft.EntityFrameworkCore;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

public class EbookCourseBuilderTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    private static EbookDiagram D(int page, string fen, string? label = null, string? san = null, string? caption = null, int ebookId = 0)
        => new() { EbookId = ebookId, Page = page, Fen = fen, Label = label, SolutionSan = san, Caption = caption, FontFamily = "opus" };

    [Fact]
    public void MoveText_NumbersMovesFromTheSideToMove()
    {
        Assert.Equal("1. Ra8+ Kd7", EbookCourseBuilder.MoveText("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", "Ra8+ Kd7"));
        Assert.Equal("5... Kd7 6. Ra7+", EbookCourseBuilder.MoveText("4k3/8/8/8/8/8/8/R3K3 b - - 0 5", "Kd7 Ra7+"));
        Assert.Null(EbookCourseBuilder.MoveText("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", "Qh5"));   // nicht spielbar
    }

    [Fact]
    public void BuildPgn_SolvedAreTasks_UnsolvedAreInfo_UnplayableDropped()
    {
        var r = EbookCourseBuilder.BuildPgn("Awerbach", [
            D(10, "4k3/8/8/8/8/8/8/R3K3 w - - 0 1", "1", "Ra8+", "Weiß am Zuge"),
            D(11, "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", "2", null, "Remis"),
            D(12, "8/8/8/2P5/8/8/8/8 w - - 0 1", "3"),                       // Lehrbild ohne Könige
        ]);
        Assert.Equal(1, r.Puzzles);
        Assert.Equal(1, r.InfoLines);
        Assert.Contains("[White \"Diagramm 1\"]", r.Text);
        Assert.Contains("{Weiß am Zuge} 1. Ra8+", r.Text);
        Assert.Contains("{Remis} {[%info]}", r.Text);
        Assert.DoesNotContain("Diagramm 3", r.Text);
    }

    [Fact]
    public async Task CreateCourse_ImportsAPersonalCourseForTheCaller()
    {
        var owner = await _kit.UserAsync("owner");
        var book = new Ebook { Title = "Erfolg im Endspiel", OwnerUserId = owner.Id, Source = EbookSource.Upload, DiagramState = EbookDiagramState.Done, DiagramCount = 2 };
        _kit.Db.Ebooks.Add(book);
        await _kit.Db.SaveChangesAsync();
        _kit.Db.EbookDiagrams.AddRange(
            D(10, "4k3/8/8/8/8/8/8/R3K3 w - - 0 1", "1", "Ra8+", ebookId: book.Id),
            D(11, "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", "2", null, "Remis", book.Id));
        await _kit.Db.SaveChangesAsync();

        var builder = new EbookCourseBuilder(_kit.Db, TestServices.Course(_kit.Db));
        var course = await builder.CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);

        Assert.Equal("Erfolg im Endspiel", course.DisplayName);
        var lines = await _kit.Db.BookPuzzles.Where(p => p.BookId == course.BookId).OrderBy(p => p.Round).ToListAsync();
        Assert.Equal(2, lines.Count);
        Assert.False(lines[0].IsInfoOnly);
        Assert.True(lines[1].IsInfoOnly);
    }

    [Fact]
    public async Task CreateCourse_WithoutAnySolution_IsRejected()
    {
        var owner = await _kit.UserAsync("owner");
        var book = new Ebook { Title = "Ohne", OwnerUserId = owner.Id, Source = EbookSource.Upload, DiagramState = EbookDiagramState.Done, DiagramCount = 1 };
        _kit.Db.Ebooks.Add(book);
        await _kit.Db.SaveChangesAsync();
        _kit.Db.EbookDiagrams.Add(D(1, "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", "1", ebookId: book.Id));
        await _kit.Db.SaveChangesAsync();

        var builder = new EbookCourseBuilder(_kit.Db, TestServices.Course(_kit.Db));
        await Assert.ThrowsAsync<DomainValidationException>(() => builder.CreateCourseAsync((EbookCaller)owner.Id, false, book.Id));
    }

    // ===== „Als Kurs anlegen“ ein zweites Mal (1.100.0): ein Kurs je Besitzer und E-Book. =====

    private const string RookMate = "4k3/8/8/8/8/8/8/R3K3 w - - 0 1";
    private const string PawnEnding = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
    private const string QueenMate = "4k3/8/8/8/8/8/8/3QK3 w - - 0 1";

    private async Task<(Ebook Book, AppUser Owner)> BookWithDiagramsAsync()
    {
        var owner = await _kit.UserAsync("owner");
        var book = new Ebook { Title = "Erfolg im Endspiel", OwnerUserId = owner.Id, Source = EbookSource.Upload, DiagramState = EbookDiagramState.Done, DiagramCount = 2 };
        _kit.Db.Ebooks.Add(book);
        await _kit.Db.SaveChangesAsync();
        _kit.Db.EbookDiagrams.AddRange(
            D(10, RookMate, "1", "Ra8+", ebookId: book.Id),
            D(11, PawnEnding, "2", "e4", "Remis", book.Id));
        await _kit.Db.SaveChangesAsync();
        return (book, owner);
    }

    private EbookCourseBuilder Builder() => new(_kit.Db, TestServices.Course(_kit.Db));

    [Fact]
    public async Task CreateCourse_Again_Unchanged_ReturnsSameCourseWithoutNewOne()
    {
        var (book, owner) = await BookWithDiagramsAsync();
        var first = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);
        Assert.Equal(EbookCourseResultDto.Created, first.Status);

        var second = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);

        Assert.Equal(EbookCourseResultDto.Unchanged, second.Status);
        // Woodpecker-Auswahl: vorhandener Kurs kommt ohne Abgleich zurück, auch wenn sich das Buch geändert hat.
        _kit.Db.EbookDiagrams.RemoveRange(_kit.Db.EbookDiagrams.Where(d => d.EbookId == book.Id));
        await _kit.Db.SaveChangesAsync();
        var kept = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id, keepExisting: true);
        Assert.Equal((first.BookId, first.PuzzleCount), (kept.BookId, kept.PuzzleCount));
        Assert.Equal(first.BookId, second.BookId);
        Assert.Equal(1, await _kit.Db.Books.CountAsync(b => b.OwnerUserId == owner.Id));
        Assert.Equal(2, await _kit.Db.BookPuzzles.CountAsync(p => p.BookId == first.BookId));
    }

    [Fact]
    public async Task CreateCourse_Again_Changed_UpdatesSameCourseAndKeepsProgress()
    {
        var (book, owner) = await BookWithDiagramsAsync();
        var first = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);
        var rookLine = await _kit.Db.BookPuzzles.SingleAsync(p => p.BookId == first.BookId && p.Fen == RookMate);
        var pawnLine = await _kit.Db.BookPuzzles.SingleAsync(p => p.BookId == first.BookId && p.Fen == PawnEnding);
        _kit.Db.CoursePuzzleResults.Add(new CoursePuzzleResult { UserId = owner.Id, BookId = first.BookId, BookPuzzleId = rookLine.Id });
        await _kit.Db.SaveChangesAsync();

        // Buch geändert: Diagramm 2 hat eine andere Lösung, ein drittes Diagramm kommt dazu.
        var d2 = await _kit.Db.EbookDiagrams.SingleAsync(d => d.EbookId == book.Id && d.Label == "2");
        d2.SolutionSan = "Kd2";
        _kit.Db.EbookDiagrams.Add(D(12, QueenMate, "3", "Qd7+", ebookId: book.Id));
        await _kit.Db.SaveChangesAsync();

        var second = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);

        Assert.Equal(EbookCourseResultDto.Updated, second.Status);
        Assert.Equal(first.BookId, second.BookId);
        Assert.Equal((1, 1, 0), (second.Added, second.Changed, second.Removed));
        Assert.Equal(1, await _kit.Db.Books.CountAsync(b => b.OwnerUserId == owner.Id));
        var lines = await _kit.Db.BookPuzzles.AsNoTracking().Where(p => p.BookId == first.BookId).OrderBy(p => p.Round).ToListAsync();
        Assert.Equal([RookMate, PawnEnding, QueenMate], lines.Select(l => l.Fen));
        Assert.Equal(rookLine.Id, lines[0].Id);                 // dieselbe Zeile …
        Assert.Equal(pawnLine.Id, lines[1].Id);
        Assert.Equal("e1d2", lines[1].Moves);                   // … mit neuer Lösung (UCI)
        Assert.Equal(1, await _kit.Db.CoursePuzzleResults.CountAsync(r => r.BookPuzzleId == rookLine.Id));   // Fortschritt bleibt

        // Danach ist der Kurs wieder aktuell.
        var third = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);
        Assert.Equal(EbookCourseResultDto.Unchanged, third.Status);
    }

    [Fact]
    public async Task CreateCourse_Again_RemovedDiagram_RemovesOnlyItsLine()
    {
        var (book, owner) = await BookWithDiagramsAsync();
        var first = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);
        _kit.Db.EbookDiagrams.Remove(await _kit.Db.EbookDiagrams.SingleAsync(d => d.EbookId == book.Id && d.Label == "2"));
        await _kit.Db.SaveChangesAsync();

        var second = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);

        Assert.Equal((EbookCourseResultDto.Updated, 0, 0, 1), (second.Status, second.Added, second.Changed, second.Removed));
        Assert.Equal([RookMate], await _kit.Db.BookPuzzles.Where(p => p.BookId == first.BookId).Select(p => p.Fen).ToListAsync());
    }

    [Fact]
    public async Task CreateCourse_Again_CorrectedPosition_KeepsLineViaDiagramId()
    {
        var (book, owner) = await BookWithDiagramsAsync();
        var first = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);
        var rookLine = await _kit.Db.BookPuzzles.AsNoTracking().SingleAsync(p => p.BookId == first.BookId && p.Fen == RookMate);
        var d1 = await _kit.Db.EbookDiagrams.SingleAsync(d => d.EbookId == book.Id && d.Label == "1");
        d1.Fen = "4k3/8/8/8/8/8/8/R4K2 w - - 0 1";   // Stellung korrigiert (König stand falsch)
        await _kit.Db.SaveChangesAsync();

        var second = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);

        Assert.Equal((EbookCourseResultDto.Updated, 0, 1, 0), (second.Status, second.Added, second.Changed, second.Removed));
        var line = await _kit.Db.BookPuzzles.AsNoTracking().SingleAsync(p => p.Id == rookLine.Id);
        Assert.Equal("4k3/8/8/8/8/8/8/R4K2 w - - 0 1", line.Fen);
    }

    [Fact]
    public async Task CreateCourse_OtherOwner_GetsOwnCourse()
    {
        var (book, owner) = await BookWithDiagramsAsync();
        var other = await _kit.UserAsync("other");
        var mine = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);

        var theirs = await Builder().CreateCourseAsync((EbookCaller)other.Id, true, book.Id);

        Assert.Equal(EbookCourseResultDto.Created, theirs.Status);
        Assert.NotEqual(mine.BookId, theirs.BookId);
        Assert.Equal(other.Id, (await _kit.Db.Books.SingleAsync(b => b.Id == theirs.BookId)).OwnerUserId);
    }

    [Fact]
    public async Task CreateCourse_LinkedOldCourseWithoutHash_IsReconciledInPlace()
    {
        // Altbestand (vor 1.100.0, per Migration verknüpft): PGN ohne Diagramm-Header, kein Hash.
        var (book, owner) = await BookWithDiagramsAsync();
        var first = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);
        var course = await _kit.Db.Books.Include(b => b.Source).SingleAsync(b => b.Id == first.BookId);
        course.SourceContentHash = null;
        course.Source.SourcePgn = System.Text.RegularExpressions.Regex.Replace(course.Source.SourcePgn!, @"\[EbookDiagram ""\d+""\]\n", "");
        await _kit.Db.SaveChangesAsync();
        var ids = await _kit.Db.BookPuzzles.Where(p => p.BookId == first.BookId).OrderBy(p => p.Id).Select(p => p.Id).ToListAsync();

        var second = await Builder().CreateCourseAsync((EbookCaller)owner.Id, false, book.Id);

        Assert.Equal(first.BookId, second.BookId);
        Assert.Equal((0, 0, 0), (second.Added, second.Changed, second.Removed));
        Assert.Equal(ids, await _kit.Db.BookPuzzles.Where(p => p.BookId == first.BookId).OrderBy(p => p.Id).Select(p => p.Id).ToListAsync());
        Assert.NotNull((await _kit.Db.Books.AsNoTracking().SingleAsync(b => b.Id == first.BookId)).SourceContentHash);
    }
}
