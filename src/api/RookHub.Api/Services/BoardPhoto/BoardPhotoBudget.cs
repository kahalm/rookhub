using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.BoardPhoto;

/// <summary>Einstellungen von „Stellung aus Bild“ (<c>BoardPhoto:*</c>). Leere Werte (Compose <c>${VAR:-}</c>) = Vorgabe.</summary>
public sealed class BoardPhotoOptions
{
    /// <summary>Monatslimit über ALLE Konten. Der Betreiber sagte „50 Euro“; abgerechnet wird in Dollar, und 50 $ bleiben
    /// unter 50 €, solange der Euro mehr wert ist als der Dollar — deshalb ohne Umrechnung.</summary>
    public const decimal DefaultMonthlyLimitUsd = 50m;
    public const int DefaultDailyPerUser = 20;
    public const decimal DefaultInputUsdPerMTok = 4m;
    public const decimal DefaultOutputUsdPerMTok = 20m;
    /// <summary>Eingabe je Aufruf, mit der die Reserve rechnet (gemessen: 2 400–6 000 bei 2 200 px).</summary>
    public const int ReserveInputTokens = 10_000;
    /// <summary>Antwort-Deckel je Aufruf (gemessen: 200–1 100).</summary>
    public const int MaxOutputTokens = 8_000;
    /// <summary>Zwei unabhängige Lesungen je Bild (<see cref="BoardPhotoReading"/>).</summary>
    public const int ReadsPerPhoto = 2;

    public bool Enabled { get; }
    public long MonthlyLimitMicroUsd { get; }
    public int DailyPerUser { get; }
    public string Model { get; }
    private readonly decimal _input;
    private readonly decimal _output;

    public BoardPhotoOptions(IConfiguration config)
    {
        Enabled = !string.Equals(config["BoardPhoto:Enabled"]?.Trim(), "false", StringComparison.OrdinalIgnoreCase);
        MonthlyLimitMicroUsd = (long)Math.Round(Read(config, "BoardPhoto:MonthlyLimitUsd", DefaultMonthlyLimitUsd) * 1_000_000m);
        DailyPerUser = (int)Read(config, "BoardPhoto:DailyPerUser", DefaultDailyPerUser);
        Model = string.IsNullOrWhiteSpace(config["BoardPhoto:Model"]) ? "claude-opus-5-5" : config["BoardPhoto:Model"]!.Trim();
        _input = Read(config, "BoardPhoto:InputUsdPerMTok", DefaultInputUsdPerMTok);
        _output = Read(config, "BoardPhoto:OutputUsdPerMTok", DefaultOutputUsdPerMTok);
    }

    public long CostMicroUsd(long inputTokens, long outputTokens) => (long)Math.Ceiling(inputTokens * _input + outputTokens * _output);

    /// <summary>Teuerster Fall eines Aufrufs.</summary>
    public long ReserveMicroUsdPerRead => CostMicroUsd(ReserveInputTokens, MaxOutputTokens);

    private static decimal Read(IConfiguration config, string key, decimal fallback)
        => decimal.TryParse(config[key], System.Globalization.NumberStyles.Number,
            System.Globalization.CultureInfo.InvariantCulture, out var v) && v >= 0 ? Math.Min(v, 100_000m) : fallback;
}

/// <summary>
/// Kostenbremse von „Stellung aus Bild“, völlig getrennt vom Formular-Budget: ein Monatslimit über alle Konten und eine
/// Tagesgrenze je Konto (Admins ausgenommen, vom Monatslimit nicht). Vor dem Aufruf wird der teuerste Fall RESERVIERT,
/// danach der wirkliche Betrag verbucht — so kann das Limit auch bei gleichzeitigen Anfragen nicht überschritten werden.
/// Stürzt die API dazwischen ab, bleibt die Reserve stehen (lieber zu streng).
/// </summary>
public sealed class BoardPhotoBudget(AppDbContext db, BoardPhotoOptions options, TimeProvider? time = null)
{
    public const string MonthlyBudget = "monthlyBudget";
    public const string DailyLimit = "dailyLimit";
    internal const string Running = "running";

    // InMemory (Tests) kennt keine Zeilensperre; gegen MariaDB reiht schon die Sperre auf die Monatszeile.
    private static readonly SemaphoreSlim InMemoryGate = new(1, 1);

    private DateTime Now => (time ?? TimeProvider.System).GetUtcNow().UtcDateTime;
    private long Reserve => options.ReserveMicroUsdPerRead * BoardPhotoOptions.ReadsPerPhoto;
    private static int MonthOf(DateTime utc) => utc.Year * 100 + utc.Month;

    /// <summary>Stand für die Oberfläche.</summary>
    public async Task<(string? Blocked, int UsedToday, bool IsAdmin)> StateAsync(int userId, CancellationToken ct = default)
    {
        var now = Now;
        var spent = await db.BoardPhotoMonths.Where(m => m.Month == MonthOf(now)).Select(m => (long?)m.SpentMicroUsd)
            .FirstOrDefaultAsync(ct) ?? 0;
        var used = await UsedTodayAsync(userId, now, ct);
        var admin = await IsAdminAsync(userId, ct);
        return (Check(spent, used, admin), used, admin);
    }

    private string? Check(long spent, int usedToday, bool admin) =>
        spent + Reserve > options.MonthlyLimitMicroUsd ? MonthlyBudget
        : !admin && usedToday >= options.DailyPerUser ? DailyLimit : null;

    /// <summary>Was heute (UTC-Tag) zählt: alles außer Fehlschlägen, die nichts gekostet haben.</summary>
    private Task<int> UsedTodayAsync(int userId, DateTime now, CancellationToken ct) =>
        db.BoardPhotoReads.CountAsync(r => r.UserId == userId && r.CreatedAt >= now.Date
            && !(r.Error != null && r.CostMicroUsd == 0), ct);

    private Task<bool> IsAdminAsync(int userId, CancellationToken ct) =>
        db.AppUsers.Where(u => u.Id == userId).Select(u => u.IsAdmin).FirstOrDefaultAsync(ct);

    /// <summary>Reserviert eine Lesung: Id der Buchung, oder der Grund der Absage.</summary>
    public async Task<(int ReadId, string? Blocked)> ReserveAsync(int userId, CancellationToken ct = default)
    {
        var now = Now;
        var admin = await IsAdminAsync(userId, ct);
        return await LockedAsync(MonthOf(now), async month =>
        {
            if (Check(month.SpentMicroUsd, await UsedTodayAsync(userId, now, ct), admin) is { } blocked) return (0, blocked);
            month.SpentMicroUsd += Reserve;
            var read = new BoardPhotoRead
            {
                UserId = userId, CreatedAt = now, CostMicroUsd = Reserve, Model = options.Model, Error = Running,
            };
            db.BoardPhotoReads.Add(read);
            await db.SaveChangesAsync(ct);
            return (read.Id, (string?)null);
        }, ct);
    }

    /// <summary>Verbucht, was die Lesung wirklich gekostet hat (die Reserve fällt weg). Ohne Abbruch-Token: das Geld ist
    /// ausgegeben, auch wenn der Browser weg ist.</summary>
    public async Task SettleAsync(int readId, long costMicroUsd, int inputTokens, int outputTokens, string? error)
    {
        var created = await db.BoardPhotoReads.Where(r => r.Id == readId).Select(r => r.CreatedAt).FirstAsync();
        await LockedAsync(MonthOf(created), async month =>
        {
            var read = await db.BoardPhotoReads.FirstAsync(r => r.Id == readId);
            month.SpentMicroUsd = Math.Max(0, month.SpentMicroUsd - read.CostMicroUsd + costMicroUsd);
            read.CostMicroUsd = costMicroUsd;
            read.InputTokens = inputTokens;
            read.OutputTokens = outputTokens;
            read.Error = error;
            await db.SaveChangesAsync();
            return true;
        }, CancellationToken.None);
    }

    /// <summary>Führt <paramref name="body"/> mit gesperrter Monatszeile aus (Transaktion in der Execution-Strategy,
    /// docs/konventionen.md; wiederholbar, deshalb beginnt jeder Versuch mit leerem ChangeTracker).</summary>
    private async Task<T> LockedAsync<T>(int month, Func<BoardPhotoMonth, Task<T>> body, CancellationToken ct)
    {
        if (!db.Database.IsRelational())
        {
            await InMemoryGate.WaitAsync(ct);
            try
            {
                db.ChangeTracker.Clear();
                var row = await db.BoardPhotoMonths.FirstOrDefaultAsync(m => m.Month == month, ct);
                if (row == null) db.BoardPhotoMonths.Add(row = new BoardPhotoMonth { Month = month });
                return await body(row);
            }
            finally { InMemoryGate.Release(); }
        }
        return await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            db.ChangeTracker.Clear();
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"INSERT IGNORE INTO BoardPhotoMonths (Month, SpentMicroUsd) VALUES ({month}, 0)", ct);
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var row = await db.BoardPhotoMonths
                .FromSqlInterpolated($"SELECT * FROM BoardPhotoMonths WHERE Month = {month} FOR UPDATE").SingleAsync(ct);
            var result = await body(row);
            await tx.CommitAsync(ct);
            return result;
        });
    }
}
