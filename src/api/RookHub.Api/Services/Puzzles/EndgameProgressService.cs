using System.Data;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Puzzles;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Services.Puzzles;

/// <summary>
/// Fortschritt und Einstellungen des Endspieltrainers im Konto (docs/api/endspieltrainer.md). Jedes Gerät meldet seinen
/// ganzen Stand; gespeichert wird je Gerät das Maximum der Lösungen und das Minimum der Bestwerte, und jede Änderung einer
/// Einstellung gilt nur einmal (<see cref="EndgameDevice.Seq"/>). Wiederholungen und überholte Meldungen ändern deshalb nichts.
/// </summary>
public partial class EndgameProgressService
{
    /// <summary>Übungen je Gerät und Einstellungen je Konto; heute gibt es rund 30 bzw. 15.</summary>
    public const int MaxKeys = 200;
    public const int MaxDevices = 100;
    public const int MaxSolved = 1_000_000;
    public const int MaxBest = 1000;
    public const int MaxSeq = 1_000_000_000;
    public const int MaxRequestBytes = 64 * 1024;
    private const int MaxAttempts = 5;

    // Die Schlüssel vergibt die Oberfläche; unbekannte (neuere Fassung) bleiben erhalten, deshalb nur Form und Anzahl.
    [GeneratedRegex(@"\A[A-Za-z0-9][A-Za-z0-9:._-]{0,63}\z")] private static partial Regex KeyPattern();
    [GeneratedRegex(@"\A[\x20-\x7e]{1,64}\z")] private static partial Regex ValuePattern();

    // Nicht SessionIdPattern: dessen $ lässt einen Zeilenumbruch am Ende durch, und varchar(36) schnitte ihn ab.
    [GeneratedRegex(@"\A[a-fA-F0-9-]{32,36}\z")] private static partial Regex DevicePattern();

    private readonly AppDbContext _db;

    public EndgameProgressService(AppDbContext db) => _db = db;

    /// <summary>Stand des Kontos ohne eigenes Gerät (Ansehen eines Kontos): alles steht unter <c>Others</c>.</summary>
    public async Task<EndgameProgressDto> GetAsync(int userId, CancellationToken ct = default) =>
        ToDto(await _db.EndgameProgresses.AsNoTracking().Where(p => p.UserId == userId).ToListAsync(ct),
            await _db.EndgameSettings.AsNoTracking().Where(s => s.UserId == userId).ToListAsync(ct));

    public async Task<EndgameProgressDto> SyncAsync(int userId, SaveEndgameProgressDto dto, CancellationToken ct = default)
    {
        Validate(dto);
        for (var attempt = 1; ; attempt++)
        {
            try { return await SyncLockedAsync(userId, dto, ct); }
            // Zwei Anfragen zugleich: dieselbe Zeile doppelt angelegt oder zwischen Lesen und Schreiben geändert. Neu lesen
            // und noch einmal zusammenführen, sonst ginge der höhere Stand verloren.
            catch (DbUpdateException ex) when (attempt < MaxAttempts && (ex is DbUpdateConcurrencyException || AuthService.IsUniqueViolation(ex)))
            {
                _db.ChangeTracker.Clear();
            }
        }
    }

    /// <summary>Die Sperre auf die Nutzerzeile reiht Meldung und Kontolöschung (die sie beim Anonymisieren sperrt und erst danach diese Tabellen
    /// leert) hintereinander: sonst schriebe eine Meldung, die das Konto noch vorfand, nach der Löschung neue Zeilen.</summary>
    private async Task<EndgameProgressDto> SyncLockedAsync(int userId, SaveEndgameProgressDto dto, CancellationToken ct)
    {
        if (!_db.Database.IsRelational()) return await SyncOnceAsync(userId, dto, ct);
        return await _db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            _db.ChangeTracker.Clear();
            await using var tx = await _db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
            await _db.Database.ExecuteSqlInterpolatedAsync($"SELECT Id FROM AppUsers WHERE Id = {userId} FOR UPDATE", ct);
            var result = await SyncOnceAsync(userId, dto, ct);
            await tx.CommitAsync(ct);
            return result;
        });
    }

    private async Task<EndgameProgressDto> SyncOnceAsync(int userId, SaveEndgameProgressDto dto, CancellationToken ct)
    {
        // Ein Token gilt nach der Kontolöschung kurz weiter; ohne die Prüfung legte ein zweites Gerät alles wieder an.
        if (!await _db.AppUsers.AnyAsync(u => u.Id == userId && u.DeletedAt == null, ct)) throw new NotFoundException("User not found.");
        var rows = await _db.EndgameProgresses.Where(p => p.UserId == userId).ToListAsync(ct);
        var settings = await _db.EndgameSettings.Where(s => s.UserId == userId).ToListAsync(ct);
        var devices = await _db.EndgameDevices.Where(d => d.UserId == userId).ToListAsync(ct);
        var now = DateTime.UtcNow;

        var own = rows.Where(r => r.DeviceId == dto.DeviceId).ToDictionary(r => r.Key, StringComparer.Ordinal);
        // Kein Platz für ein weiteres Gerät: nur seine Zähler fallen weg, Einstellungen und Mitlesen gehen weiter.
        var full = own.Count == 0 && dto.Progress.Count > 0 && rows.Select(r => r.DeviceId).Distinct().Count() >= MaxDevices;
        foreach (var (key, count) in full ? [] : dto.Progress)
        {
            if (!own.TryGetValue(key, out var row))
            {
                row = new EndgameProgress { UserId = userId, DeviceId = dto.DeviceId, Key = key, Solved = count.Solved, Best = count.Best, UpdatedAt = now };
                own[key] = row;
                rows.Add(row);
                _db.EndgameProgresses.Add(row);
                continue;
            }
            var (solved, best) = (Math.Max(row.Solved, count.Solved), Min(row.Best, count.Best));
            if (solved == row.Solved && best == row.Best) continue;
            (row.Solved, row.Best, row.UpdatedAt) = (solved, best, now);
        }
        if (own.Count > MaxKeys) throw new DomainValidationException($"At most {MaxKeys} exercises.");

        var byKey = settings.ToDictionary(s => s.Key, StringComparer.Ordinal);
        var device = devices.FirstOrDefault(d => d.DeviceId == dto.DeviceId);
        var changed = dto.Changed.Where(c => c.Value.Seq > (device?.Seq ?? 0)).ToDictionary(c => c.Key, c => c.Value.Value);
        foreach (var (key, value) in dto.Initial.Where(i => !dto.Changed.ContainsKey(i.Key)).Concat(changed))
        {
            if (!byKey.TryGetValue(key, out var row))
            {
                row = new EndgameSetting { UserId = userId, Key = key, Value = value, UpdatedAt = now };
                byKey[key] = row;
                settings.Add(row);
                _db.EndgameSettings.Add(row);
            }
            else if (row.Value != value && changed.ContainsKey(key)) (row.Value, row.UpdatedAt) = (value, now);
        }
        if (settings.Count > MaxKeys) throw new DomainValidationException($"At most {MaxKeys} settings.");

        if (changed.Count > 0)
        {
            if (device is null)
            {
                // Die Nummer eines lange stillen Geräts darf weg: schlimmstenfalls gilt dessen letzte Änderung ein zweites Mal.
                if (devices.Count >= MaxDevices) _db.EndgameDevices.Remove(devices.MinBy(d => d.UpdatedAt)!);
                _db.EndgameDevices.Add(device = new EndgameDevice { UserId = userId, DeviceId = dto.DeviceId });
            }
            (device.Seq, device.UpdatedAt) = (dto.Changed.Values.Max(c => c.Seq), now);
        }

        await _db.SaveChangesAsync(ct);
        return ToDto(rows, settings, dto.DeviceId, device?.Seq ?? 0, full);
    }

    private static void Validate(SaveEndgameProgressDto dto)
    {
        if (!DevicePattern().IsMatch(dto.DeviceId)) throw new DomainValidationException("Invalid device id.");
        if (dto.Progress.Count > MaxKeys || dto.Changed.Count > MaxKeys || dto.Initial.Count > MaxKeys)
            throw new DomainValidationException($"At most {MaxKeys} entries.");
        if (dto.Progress.Keys.Concat(dto.Changed.Keys).Concat(dto.Initial.Keys).Any(k => !KeyPattern().IsMatch(k)))
            throw new DomainValidationException("Invalid key.");
        if (dto.Progress.Values.Any(c => c is null || c.Solved is < 1 or > MaxSolved || c.Best is < 0 or > MaxBest))
            throw new DomainValidationException("Invalid progress.");
        if (dto.Changed.Values.Any(c => c is null || c.Seq is < 1 or > MaxSeq)) throw new DomainValidationException("Invalid change.");
        if (dto.Changed.Values.Select(c => c.Value).Concat(dto.Initial.Values).Any(v => v is null || !ValuePattern().IsMatch(v)))
            throw new DomainValidationException("Invalid value.");
    }

    private static EndgameProgressDto ToDto(List<EndgameProgress> rows, List<EndgameSetting> settings, string? deviceId = null, int seq = 0,
        bool full = false) => new()
    {
        Seq = seq,
        Full = full,
        Own = rows.Where(r => r.DeviceId == deviceId).ToDictionary(r => r.Key, r => new EndgameCountDto { Solved = r.Solved, Best = r.Best }),
        Others = rows.Where(r => r.DeviceId != deviceId).GroupBy(r => r.Key)
            .ToDictionary(g => g.Key, g => new EndgameCountDto { Solved = g.Sum(r => r.Solved), Best = g.Min(r => r.Best) }),
        Settings = settings.ToDictionary(s => s.Key, s => s.Value),
    };

    private static int? Min(int? a, int? b) => a is null ? b : b is null ? a : Math.Min(a.Value, b.Value);
}
