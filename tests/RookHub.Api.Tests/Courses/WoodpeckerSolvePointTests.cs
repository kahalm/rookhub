using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests.Courses;

/// <summary>„Ab hier gelöst“ (1.114.0): Punkt je Nutzer und Aufgabe, Umwertung nur des offenen, gescheiterten Versuchs.</summary>
public class WoodpeckerSolvePointTests : IDisposable
{
    private const int UserId = 1, OtherId = 2;
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly WoodpeckerService _service;
    private int _bookId, _first, _second;

    public WoodpeckerSolvePointTests() => _service = new WoodpeckerService(_db);
    public void Dispose() => _db.Dispose();

    /// <summary>Kurs mit zwei Aufgaben à fünf Halbzügen, Löser zieht 0, 2, 4.</summary>
    private async Task<int> PlanAsync()
    {
        _db.AppUsers.AddRange(new AppUser { Id = UserId, Username = "u", PasswordHash = "h" }, new AppUser { Id = OtherId, Username = "o", PasswordHash = "h" });
        var book = new Book { FileName = "w.pgn", DisplayName = "W", OwnerUserId = UserId, Source = new BookSource() };
        _db.Books.Add(book);
        await _db.SaveChangesAsync();
        BookPuzzle Line(string r) => new() { LineId = "w:" + r, BookFileName = "w.pgn", BookId = book.Id, Round = r, StartPly = -1,
            Fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", Moves = "e2e4 e7e5 g1f3 b8c6 f1c4" };
        var (a, b) = (Line("1"), Line("2"));
        _db.BookPuzzles.AddRange(a, b);
        await _db.SaveChangesAsync();
        (_bookId, _first, _second) = (book.Id, a.Id, b.Id);
        return (await _service.CreateAsync(UserId, false, new CreateWoodpeckerPlanDto { BookIds = [_bookId] })).Id;
    }

    private Task Record(int plan, bool solved, int seconds = 50, int hints = 2) => _service.RecordAttemptAsync(UserId, plan,
        new RecordWoodpeckerAttemptDto { BookPuzzleId = _first, Solved = solved, TimeSeconds = seconds, HintsUsed = hints });

    private static SetWoodpeckerSolvePointDto Point(int? count, bool? solved = null, int seconds = 20, int hints = 1, int cycle = 1,
        int reportedSeconds = 50) => new()
    {
        MoveCount = count,
        Attempt = solved is { } s ? new WoodpeckerOpenAttemptDto { Cycle = cycle, TimeSeconds = reportedSeconds, HintsUsed = 2, Solved = s, SolvedSeconds = seconds, SolvedHints = hints } : null,
    };

    private async Task<(bool, int, int)> Attempt()
    {
        var a = await _db.WoodpeckerAttempts.AsNoTracking().SingleAsync();   // nie ein zweiter Datensatz
        return (a.Solved, a.TimeSeconds, a.HintsUsed);
    }

    [Fact]
    public async Task FehlerNachDemPunkt_ZaehltAlsGeloest_VerschiebenUndZuruecksetzenStellenWiederHer()
    {
        var plan = await PlanAsync();
        await Record(plan, false);

        var dto = await _service.SetSolvePointAsync(UserId, plan, _first, Point(1, solved: true));
        Assert.Equal((true, 20, 1), await Attempt());
        Assert.Equal((1, 1, 20), (dto.Plan.Cycles[0].Attempted, dto.Plan.Cycles[0].Solved, dto.Plan.Cycles[0].TimeSeconds));
        await _service.SetSolvePointAsync(UserId, plan, _first, Point(1, solved: true));   // Wiederholung (Warteschlange): gleich
        Assert.Equal((true, 20, 1), await Attempt());

        dto = await _service.SetSolvePointAsync(UserId, plan, _first, Point(5, solved: false));
        Assert.Equal((false, 50, 2), await Attempt());
        Assert.Equal(0, dto.Plan.Cycles[0].Solved);
        Assert.False(dto.AttemptSolved);

        await _service.SetSolvePointAsync(UserId, plan, _first, Point(3, solved: true, seconds: 30));
        Assert.Equal((true, 30, 1), await Attempt());
        await _service.SetSolvePointAsync(UserId, plan, _first, Point(null, solved: false));
        Assert.Equal((false, 50, 2), await Attempt());
        Assert.Empty(_db.WoodpeckerSolvePoints);
    }

    [Fact]
    public async Task NichtUmgewertet_GeloesterVersuch_AndererZyklus_AnderesGeraet_DreiTipps()
    {
        var plan = await PlanAsync();
        await Record(plan, false);
        await _service.SetSolvePointAsync(UserId, plan, _first, Point(1));                                   // ohne Versuchsangabe
        await _service.SetSolvePointAsync(UserId, plan, _first, Point(1, solved: true, cycle: 2));
        await _service.SetSolvePointAsync(UserId, plan, _first, Point(1, solved: true, reportedSeconds: 51));
        await _service.SetSolvePointAsync(UserId, plan, _first, Point(1, solved: true, hints: 3));
        Assert.Equal((false, 50, 2), await Attempt());

        var a = await _db.WoodpeckerAttempts.SingleAsync();
        a.Solved = true;   // von Haus aus gelöst
        await _db.SaveChangesAsync();
        await _service.SetSolvePointAsync(UserId, plan, _first, Point(5, solved: false));
        Assert.Equal((true, 50, 2), await Attempt());
    }

    [Fact]
    public async Task Punkt_GiltFuerAllePlaeneDesNutzers_NichtFuerAndere_UndNurFuerDieseLinie()
    {
        var plan = await PlanAsync();
        Assert.Null((await _service.GetNextAsync(UserId, plan)).SolvePoint);
        await Record(plan, true);
        await _service.SetSolvePointAsync(UserId, plan, _first, Point(3));
        Assert.Null((await _service.GetNextAsync(UserId, plan)).SolvePoint);   // zweite Aufgabe

        var second = await _service.CreateAsync(UserId, false, new CreateWoodpeckerPlanDto { BookIds = [_bookId], ArchiveCurrent = true });
        var next = await _service.GetNextAsync(UserId, second.Id);
        Assert.Equal((_first, 3), (next.Puzzle!.Id, next.SolvePoint));
        var foreign = await _service.CreateAsync(OtherId, true, new CreateWoodpeckerPlanDto { BookIds = [_bookId] });
        Assert.Null((await _service.GetNextAsync(OtherId, foreign.Id, isAdmin: true)).SolvePoint);

        (await _db.BookPuzzles.FindAsync(_first))!.Moves = "e2e4 e7e5 g1f3 b8c6 f1b5";   // Buch geändert → ignoriert
        await _db.SaveChangesAsync();
        Assert.Null((await _service.GetNextAsync(UserId, second.Id)).SolvePoint);
    }

    [Fact]
    public async Task Pruefungen_FremderPlan_FremdeAufgabe_OhneVersuch_UngueltigerHalbzug()
    {
        var plan = await PlanAsync();
        await Assert.ThrowsAsync<ConflictException>(() => _service.SetSolvePointAsync(UserId, plan, _first, Point(1)));
        await Record(plan, true);
        await Assert.ThrowsAsync<NotFoundException>(() => _service.SetSolvePointAsync(OtherId, plan, _first, Point(1)));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.SetSolvePointAsync(UserId, plan, 9999, Point(1)));
        await Assert.ThrowsAsync<ConflictException>(() => _service.SetSolvePointAsync(UserId, plan, _second, Point(1)));
        foreach (var bad in new[] { -1, 0, 2, 4, 6 })
            await Assert.ThrowsAsync<DomainValidationException>(() => _service.SetSolvePointAsync(UserId, plan, _first, Point(bad)));
        Assert.Empty(_db.WoodpeckerSolvePoints);
    }

    [Theory]
    [InlineData(-1, 1, true)]
    [InlineData(-1, 2, false)]
    [InlineData(0, 1, false)]    // der Setup-Zug des Gegners
    [InlineData(0, 2, true)]
    [InlineData(0, 5, true)]     // Linienende nach einem Gegnerzug = ganze Linie
    [InlineData(2, 4, true)]
    [InlineData(2, 2, false)]
    public void IsSolvePoint_NurEigeneZuegeOderLinienende(int startPly, int count, bool ok) =>
        Assert.Equal(ok, WoodpeckerService.IsSolvePoint(new BookPuzzle { StartPly = startPly, Moves = "a b c d e" }, count));
}
