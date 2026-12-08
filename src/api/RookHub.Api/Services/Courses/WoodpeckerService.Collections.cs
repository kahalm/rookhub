using Microsoft.EntityFrameworkCore;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Courses;

/// <summary>Eigene Aufgabensammlungen: speichern, umbenennen, löschen, erneut starten. Gezählt und
/// gestartet werden nur Aufgaben aus Kursen, die der Nutzer gerade öffnen darf; eine Sammlung aus einer angenommenen
/// Einladung (<see cref="WoodpeckerCollection.IsShared"/>) ist ganz spielbar, aber nicht weiterteilbar.</summary>
public partial class WoodpeckerService
{
    public async Task<List<WoodpeckerCollectionDto>> GetCollectionsAsync(int userId, bool isAdmin, CancellationToken ct = default)
    {
        var list = await _db.WoodpeckerCollections.AsNoTracking().Where(c => c.UserId == userId)
            .OrderByDescending(c => c.CreatedAt).ThenByDescending(c => c.Id)
            .Select(c => new { c.Id, c.Name, c.CreatedAt, c.IsShared }).ToListAsync(ct);
        var shares = await BookSharesAsync(list.Select(c => c.Id).ToList(), ct);
        var open = await PlayableBooksAsync(shares.Select(s => s.BookId), userId, isAdmin, ct);
        var calculation = await CalculationBooksAsync(shares, ct);
        return list.Select(c =>
        {
            var mine = shares.Where(s => s.CollectionId == c.Id).ToList();
            return new WoodpeckerCollectionDto
            {
                Id = c.Id, Name = c.Name, CreatedAt = c.CreatedAt, Count = mine.Sum(s => s.Count),
                Playable = mine.Where(s => c.IsShared ? !calculation.Contains(s.BookId) : open.ContainsKey(s.BookId)).Sum(s => s.Count),
                CanShare = mine.Count > 0 && mine.All(s => open.ContainsKey(s.BookId)),
            };
        }).ToList();
    }

    private async Task<HashSet<int>> CalculationBooksAsync(List<BookShare> shares, CancellationToken ct)
    {
        var ids = shares.Select(s => s.BookId).Distinct().ToList();
        return (await _db.Books.Where(b => ids.Contains(b.Id) && b.IsCalculation).Select(b => b.Id).ToListAsync(ct)).ToHashSet();
    }

    /// <summary>Sammlung aus einer Auswahl oder aus dem Satz eines Trainings (hat es schon eine, kommt die zurück).</summary>
    public async Task<WoodpeckerCollectionDto> CreateCollectionAsync(int userId, bool isAdmin, CreateWoodpeckerCollectionDto dto,
        CancellationToken ct = default)
    {
        if ((dto.Sources == null) == (dto.PlanId == null)) throw new DomainValidationException("Choose either puzzles or a training.");
        WoodpeckerPlan? plan = null;
        List<SetLine> lines;
        string name;
        if (dto.PlanId is { } planId)
        {
            plan = await LoadAsync(userId, planId, ct);
            if (plan.CollectionId is { } existing)
                return (await GetCollectionsAsync(userId, isAdmin, ct)).First(c => c.Id == existing);
            if (plan.Cycles.First(c => c.Number == 1).FinishedAt == null)
                throw new ConflictException("The set is still growing. Finish the first cycle first.");
            lines = await _db.WoodpeckerSetItems.Where(i => i.PlanId == planId).OrderBy(i => i.Position).ThenBy(i => i.Id)
                .Select(i => new SetLine(i.BookPuzzleId, i.BookId)).ToListAsync(ct);
            if (lines.Count == 0) throw new DomainValidationException("Choose at least one puzzle.");
            name = plan.Name;
        }
        else
        {
            var books = await CheckBooksAsync(userId, isAdmin, dto.Sources!.Select(s => s.BookId).Distinct().ToList(), ct);
            lines = await ResolveSourcesAsync(dto.Sources!, ct);
            name = NameOf(lines.Select(l => l.BookId).Distinct(), books);
        }
        if (await _db.WoodpeckerCollections.CountAsync(c => c.UserId == userId, ct) >= WoodpeckerRules.MaxCollections)
            throw new ConflictException($"You can keep at most {WoodpeckerRules.MaxCollections} collections. Delete one first.");
        var collection = NewCollection(userId, CleanName(dto.Name) ?? name, lines);
        _db.WoodpeckerCollections.Add(collection);
        if (plan != null) (plan.Collection, collection.IsShared) = (collection, plan.IsShared);
        await _db.SaveChangesAsync(ct);
        return (await GetCollectionsAsync(userId, isAdmin, ct)).First(c => c.Id == collection.Id);
    }

    public async Task RenameCollectionAsync(int userId, int collectionId, string? name, CancellationToken ct = default)
    {
        var collection = await LoadCollectionAsync(userId, collectionId, ct);
        collection.Name = CleanName(name) ?? throw new DomainValidationException("Enter a name.");
        await _db.SaveChangesAsync(ct);
    }

    /// <summary>Trainings behalten ihren eigenen Satz; offene Einladungen auf diese Sammlung verfallen.</summary>
    public async Task DeleteCollectionAsync(int userId, int collectionId, CancellationToken ct = default)
    {
        var collection = await LoadCollectionAsync(userId, collectionId, ct);
        _db.WoodpeckerChallengeMembers.RemoveRange(await _db.WoodpeckerChallengeMembers
            .Where(m => m.Status == WoodpeckerMemberStatus.Pending && m.Challenge!.OwnerUserId == userId
                && m.Challenge.Members.Any(o => o.UserId == userId && o.CollectionId == collectionId)).ToListAsync(ct));
        // InMemory kennt kein SET NULL/CASCADE — ausdrücklich (MariaDB erledigte es selbst).
        foreach (var m in await _db.WoodpeckerChallengeMembers.Where(m => m.CollectionId == collectionId).ToListAsync(ct)) m.CollectionId = null;
        foreach (var p in await _db.WoodpeckerPlans.Where(p => p.CollectionId == collectionId).ToListAsync(ct)) p.CollectionId = null;
        _db.WoodpeckerCollections.Remove(collection);
        await _db.SaveChangesAsync(ct);
    }

    internal async Task<WoodpeckerCollection> LoadCollectionAsync(int userId, int collectionId, CancellationToken ct) =>
        await _db.WoodpeckerCollections.FirstOrDefaultAsync(c => c.Id == collectionId && c.UserId == userId, ct)
        ?? throw new NotFoundException("Collection not found.");

    /// <summary>Training aus einer eigenen Sammlung (<see cref="CreateWoodpeckerPlanDto.CollectionId"/>).</summary>
    private async Task<WoodpeckerPlanDto> StartCollectionAsync(int userId, bool isAdmin, CreateWoodpeckerPlanDto dto, DateTime startedAt,
        CancellationToken ct, int utcOffsetMinutes)
    {
        var collection = await LoadCollectionAsync(userId, dto.CollectionId!.Value, ct);
        var lines = collection.IsShared ? await PlayableLinesAsync(collection.Id, null, false, ct) : await PlayableLinesAsync(collection.Id, userId, isAdmin, ct);
        var plan = FixedPlan(userId, collection, lines, startedAt);
        return await InsertAsync(userId, plan, dto.ArchiveCurrent, ct, utcOffsetMinutes);
    }

    /// <summary>Einladung annehmen: eigene Kopie + Training, in EINEM Speichern mit <paramref name="onAdd"/> (Status des Teilnehmers).
    /// Die Einladung prüft der Aufrufer.</summary>
    internal async Task<WoodpeckerPlanDto> StartCopyAsync(int userId, int sourceId, AppUser owner, string name, bool archiveCurrent,
        Action<WoodpeckerPlan> onAdd, CancellationToken ct, int utcOffsetMinutes)
    {
        var (copy, lines) = await SharedCopyAsync(userId, sourceId, owner, name, ct);
        return await InsertAsync(userId, FixedPlan(userId, copy, lines, Now), archiveCurrent, ct, utcOffsetMinutes, onAdd);
    }

    /// <summary>Nur die Kopie, ohne Training (speichert der Aufrufer).</summary>
    internal async Task AddCopyAsync(int userId, int sourceId, AppUser owner, string name, CancellationToken ct)
    {
        if (await _db.WoodpeckerCollections.CountAsync(c => c.UserId == userId, ct) >= WoodpeckerRules.MaxCollections)
            throw new ConflictException($"You can keep at most {WoodpeckerRules.MaxCollections} collections. Delete one first.");
        _db.WoodpeckerCollections.Add((await SharedCopyAsync(userId, sourceId, owner, name, ct)).Copy);
    }

    /// <summary>Hier entsteht die Freigabe: nur Aufgaben, die der Absender JETZT aus eigenem Recht öffnen darf.</summary>
    private async Task<(WoodpeckerCollection Copy, List<SetLine> Lines)> SharedCopyAsync(int userId, int sourceId, AppUser owner, string name, CancellationToken ct)
    {
        var lines = await PlayableLinesAsync(sourceId, owner.Id, owner.IsAdmin, ct);
        var copy = NewCollection(userId, name, lines);
        copy.IsShared = true;
        return (copy, lines);
    }

    /// <summary>Spielbare Aufgaben in Reihenfolge der Sammlung; keine → 400. <paramref name="userId"/> <c>null</c> = ohne Kursprüfung
    /// (Sammlung aus einer Einladung), Kalkulationsbücher bleiben immer draußen.</summary>
    private async Task<List<SetLine>> PlayableLinesAsync(int collectionId, int? userId, bool isAdmin, CancellationToken ct)
    {
        var lines = await _db.WoodpeckerCollectionItems.AsNoTracking()
            .Where(i => i.CollectionId == collectionId && !i.BookPuzzle!.IsInfoOnly && !i.Book!.IsCalculation)
            .OrderBy(i => i.Position).ThenBy(i => i.Id).Select(i => new SetLine(i.BookPuzzleId, i.BookId)).ToListAsync(ct);
        if (userId is { } id)
        {
            var open = await PlayableBooksAsync(lines.Select(l => l.BookId), id, isAdmin, ct);
            lines = lines.Where(l => open.ContainsKey(l.BookId)).ToList();
        }
        if (lines.Count == 0) throw new DomainValidationException("None of these puzzles is available right now.");
        return lines;
    }

    internal sealed record BookShare(int CollectionId, int BookId, int Count);

    internal async Task<List<BookShare>> BookSharesAsync(List<int> collectionIds, CancellationToken ct) =>
        (await _db.WoodpeckerCollectionItems.Where(i => collectionIds.Contains(i.CollectionId) && !i.BookPuzzle!.IsInfoOnly)
            .GroupBy(i => new { i.CollectionId, i.BookId }).Select(g => new { g.Key.CollectionId, g.Key.BookId, Count = g.Count() })
            .ToListAsync(ct)).Select(g => new BookShare(g.CollectionId, g.BookId, g.Count)).ToList();

    /// <summary>Kurse mit Zugang und Lösungen → Anzeigename.</summary>
    internal async Task<Dictionary<int, string>> PlayableBooksAsync(IEnumerable<int> bookIds, int userId, bool isAdmin, CancellationToken ct)
    {
        var ids = bookIds.Distinct().ToList();
        var open = new Dictionary<int, string>();
        foreach (var b in await _db.Books.Where(b => ids.Contains(b.Id) && !b.IsCalculation).Select(b => new { b.Id, b.DisplayName, b.FileName }).ToListAsync(ct))
            if (await CourseAccess.CanAccessAsync(_db, userId, b.Id, isAdmin, ct))
                open[b.Id] = string.IsNullOrWhiteSpace(b.DisplayName) ? b.FileName : b.DisplayName;
        return open;
    }

    private static string? CleanName(string? name)
    {
        name = name?.Trim();
        return string.IsNullOrEmpty(name) ? null : name.Length > 200 ? name[..200] : name;
    }

    private static string NameOf(IEnumerable<int> bookIds, Dictionary<int, string> books)
    {
        var name = string.Join(" + ", bookIds.Select(id => books[id]));
        return name.Length > 200 ? name[..197] + "..." : name;
    }

    private WoodpeckerCollection NewCollection(int userId, string name, List<SetLine> lines) => new()
    {
        UserId = userId, Name = name, CreatedAt = Now,
        Items = lines.Select((l, i) => new WoodpeckerCollectionItem { BookId = l.BookId, BookPuzzleId = l.Id, Position = i }).ToList(),
    };

    /// <summary>Training mit festem Satz: die Aufgaben werden in seinen EIGENEN Satz kopiert.</summary>
    private WoodpeckerPlan FixedPlan(int userId, WoodpeckerCollection collection, List<SetLine> lines, DateTime startedAt) => new()
    {
        UserId = userId, Name = collection.Name, CreatedAt = Now, Collection = collection, IsShared = collection.IsShared, FixedSetSize = lines.Count,
        Books = lines.Select(l => l.BookId).Distinct().Select((id, i) => new WoodpeckerPlanBook { BookId = id, Position = i }).ToList(),
        SetItems = lines.Select((l, i) => new WoodpeckerSetItem { BookId = l.BookId, BookPuzzleId = l.Id, Position = i }).ToList(),
        Cycles = { new WoodpeckerCycle { Number = 1, StartedAt = startedAt } },
    };
}
