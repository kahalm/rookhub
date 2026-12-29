using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Services.Repertoires;

/// <summary>Lernziele eines Nutzers (#88): anlegen, ändern, löschen. Gerechnet wird in der Oberfläche.</summary>
public class LearningGoalService(AppDbContext db)
{
    public const int MaxGoals = 50;
    public const int MaxDays = 3660;

    /// <summary>Älteste zuerst. Repertoires, die der Nutzer nicht mehr lesen darf, fehlen; ein Ziel kann so leer sein.</summary>
    public async Task<List<LearningGoalDto>> ListAsync(int userId, CancellationToken ct = default)
    {
        var goals = await db.LearningGoals.AsNoTracking().Include(g => g.Repertoires)
            .Where(g => g.UserId == userId).OrderBy(g => g.Id).ToListAsync(ct);
        var ids = goals.SelectMany(g => g.Repertoires).Select(r => r.RepertoireId).ToList();
        var names = await RepertoireAccess.ReadableBy(db, userId).Where(r => ids.Contains(r.Id))
            .ToDictionaryAsync(r => r.Id, r => r.Name, ct);
        return goals.Select(g => ToDto(g, names)).ToList();
    }

    public Task<LearningGoalDto> CreateAsync(int userId, LearningGoalRequest req, CancellationToken ct = default) => SaveAsync(userId, null, req, ct);

    public Task<LearningGoalDto> UpdateAsync(int userId, int id, LearningGoalRequest req, CancellationToken ct = default) => SaveAsync(userId, id, req, ct);

    public async Task DeleteAsync(int userId, int id, CancellationToken ct = default)
    {
        db.LearningGoals.Remove(await FindAsync(userId, id, ct));
        await db.SaveChangesAsync(ct);
    }

    private async Task<LearningGoal> FindAsync(int userId, int id, CancellationToken ct) =>
        await db.LearningGoals.Include(g => g.Repertoires).FirstOrDefaultAsync(g => g.Id == id && g.UserId == userId, ct)
        ?? throw new NotFoundException("Learning goal not found.");

    private async Task<LearningGoalDto> SaveAsync(int userId, int? id, LearningGoalRequest req, CancellationToken ct)
    {
        if (req.DueDay is null == req.LinesPerDay is null) throw new DomainValidationException("Set either a due day or lines per day.");
        if (req.DueDay is { } due && (due <= req.StartDay || due.DayNumber - req.StartDay.DayNumber > MaxDays))
            throw new DomainValidationException("The due day must be after the start day.");

        var goal = id is { } known ? await FindAsync(userId, known, ct) : new LearningGoal { UserId = userId };
        if (id is null && await db.LearningGoals.CountAsync(g => g.UserId == userId, ct) >= MaxGoals)
            throw new DomainValidationException($"At most {MaxGoals} learning goals.");

        var ids = req.RepertoireIds.Distinct().ToList();
        var names = await RepertoireAccess.ReadableBy(db, userId).Where(r => ids.Contains(r.Id)).ToDictionaryAsync(r => r.Id, r => r.Name, ct);
        if (names.Count != ids.Count) throw new NotFoundException("Repertoire not found.");
        if (await db.LearningGoalRepertoires.AnyAsync(r => r.UserId == userId && r.GoalId != goal.Id && ids.Contains(r.RepertoireId), ct))
            throw Taken();

        (goal.StartDay, goal.DueDay, goal.LinesPerDay, goal.Weekdays) = (req.StartDay, req.DueDay, req.LinesPerDay, req.Weekdays);
        goal.Repertoires.RemoveAll(r => !ids.Contains(r.RepertoireId));
        goal.Repertoires.AddRange(ids.Except(goal.Repertoires.Select(r => r.RepertoireId)).ToList()
            .Select(r => new LearningGoalRepertoire { UserId = userId, RepertoireId = r }));
        if (id is null) db.LearningGoals.Add(goal);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException ex) when (AuthService.IsUniqueViolation(ex)) { throw Taken(); }
        return ToDto(goal, names);
    }

    private static ConflictException Taken() => new("A repertoire already belongs to another learning goal.");

    private static LearningGoalDto ToDto(LearningGoal g, Dictionary<int, string> names) => new(g.Id,
        g.Repertoires.Where(r => names.ContainsKey(r.RepertoireId)).OrderBy(r => r.RepertoireId).Select(r => new LearningGoalRepertoireDto(r.RepertoireId, names[r.RepertoireId])).ToList(),
        g.StartDay, g.DueDay, g.LinesPerDay, g.Weekdays);
}
