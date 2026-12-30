using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using RookHub.Api.Data;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests.Courses;

/// <summary>Kapitel-Uhr des Kalkulations-Modus im Konto (1.020.1) — vorher nur im localStorage, beim Abmelden weg.</summary>
public class CalcChapterTimeServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly CalcChapterTimeService _svc;

    public CalcChapterTimeServiceTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _svc = new CalcChapterTimeService(_db);
    }

    public void Dispose() => _db.Dispose();

    private async Task<(int user, int other, int book)> SeedAsync()
    {
        var u = new AppUser { Username = "u", PasswordHash = "h" };
        var o = new AppUser { Username = "o", PasswordHash = "h" };
        _db.AppUsers.AddRange(u, o);
        await _db.SaveChangesAsync();
        var b = new Book { FileName = "calc.pgn", DisplayName = "Calc", OwnerUserId = u.Id, IsCalculation = true,
            CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow, Source = new BookSource() };
        _db.Books.Add(b);
        await _db.SaveChangesAsync();
        return (u.Id, o.Id, b.Id);
    }

    [Fact]
    public async Task Set_KeepsHigherPerChapter_AndGetReturnsIt()
    {
        var s = await SeedAsync();
        await _svc.SetAsync(s.user, s.book, false, new Dictionary<string, int> { ["A"] = 120, [""] = 5 });
        var r = await _svc.SetAsync(s.user, s.book, false, new Dictionary<string, int> { ["A"] = 60, ["B"] = 30 });
        Assert.Equal(120, r["A"]);   // ein älteres Gerät setzt nicht herab
        Assert.Equal(30, r["B"]);
        var got = await _svc.GetAsync(s.user, s.book, false);
        Assert.Equal(3, got.Count);
        Assert.Equal(5, got[""]);
    }

    [Fact]
    public async Task ForeignBook_404_Invalid_400()
    {
        var s = await SeedAsync();
        await Assert.ThrowsAsync<NotFoundException>(() => _svc.GetAsync(s.other, s.book, false));
        await Assert.ThrowsAsync<DomainValidationException>(() => _svc.SetAsync(s.user, s.book, false,
            new Dictionary<string, int> { [new string('k', CalcChapterTimeService.MaxChapterLength + 1)] = 1 }));
        await Assert.ThrowsAsync<DomainValidationException>(() => _svc.SetAsync(s.user, s.book, false,
            new Dictionary<string, int> { ["A"] = -1 }));
    }

    /// <summary>Lässt das Speichern neuer Kapitelzeiten scheitern, solange <paramref name="failures"/> reicht, und zählt mit.</summary>
    private sealed class FailInserts(int failures, string message) : SaveChangesInterceptor
    {
        public int Calls { get; private set; }

        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            if (eventData.Context!.ChangeTracker.Entries<CalcChapterTime>().Any(e => e.State == EntityState.Added))
            {
                Calls++;
                if (Calls > 20) throw new InvalidOperationException("Zu viele Versuche");   // Riegel für den Test selbst
                if (Calls <= failures) throw new DbUpdateException("save", new InvalidOperationException(message));
            }
            return base.SavingChangesAsync(eventData, result, cancellationToken);
        }
    }

    private async Task<(CalcChapterTimeService Svc, FailInserts Fail, AppDbContext Db, int User, int Book)> FailingAsync(int failures, string message)
    {
        var name = Guid.NewGuid().ToString();
        var fail = new FailInserts(failures, message);
        var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(name).AddInterceptors(fail).Options);
        var u = new AppUser { Username = "u", PasswordHash = "h" };
        db.AppUsers.Add(u);
        await db.SaveChangesAsync();
        var b = new Book { FileName = "calc.pgn", DisplayName = "Calc", OwnerUserId = u.Id, IsCalculation = true, Source = new BookSource() };
        db.Books.Add(b);
        await db.SaveChangesAsync();
        return (new CalcChapterTimeService(db), fail, db, u.Id, b.Id);
    }

    [Fact]
    public async Task Set_UniqueViolation_IsRepeatedOnce_ThenPassedOn()
    {
        var (svc, fail, db, user, book) = await FailingAsync(int.MaxValue, "Duplicate entry for key 'PRIMARY'");
        using var _ = db;
        await Assert.ThrowsAsync<DbUpdateException>(() => svc.SetAsync(user, book, false, new Dictionary<string, int> { ["A"] = 10 }));
        Assert.Equal(2, fail.Calls);
    }

    [Fact]
    public async Task Set_OtherDatabaseError_IsNotRepeated()
    {
        var (svc, fail, db, user, book) = await FailingAsync(int.MaxValue, "Data too long for column");
        using var _ = db;
        await Assert.ThrowsAsync<DbUpdateException>(() => svc.SetAsync(user, book, false, new Dictionary<string, int> { ["A"] = 10 }));
        Assert.Equal(1, fail.Calls);
    }

    [Fact]
    public async Task Set_UniqueViolationOnce_SavesEveryChapter()
    {
        var (svc, _, db, user, book) = await FailingAsync(1, "Duplicate entry for key 'PRIMARY'");
        using var _d = db;
        var r = await svc.SetAsync(user, book, false, new Dictionary<string, int> { ["A"] = 10, ["B"] = 20 });
        Assert.Equal((10, 20), (r["A"], r["B"]));
        Assert.Equal(2, await db.CalcChapterTimes.CountAsync());
    }
}
