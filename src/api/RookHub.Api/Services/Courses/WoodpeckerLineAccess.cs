using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// DIE Regel, welche Aufgaben ein Woodpecker-Training seinem Besitzer zeigt. Normal gilt der Kurszugang
/// (<see cref="CourseAccess.CanAccessAsync"/>, R3-003). Ein GETEILTER Satz (<see cref="WoodpeckerPlan.IsShared"/>, nur durch
/// Annehmen einer Einladung) gibt genau seine Satzaufgaben frei, auch ohne den Kurs (Nutzerwunsch 08.12.2026: „dann sollen
/// die puzzles darin auch geteilt sein. egal ob der andre den kurs hat oder nicht“). Kurs, Kursliste, übrige Aufgaben und
/// Exporte fragen weiter nur <see cref="CourseAccess"/>.
/// </summary>
public static class WoodpeckerLineAccess
{
    /// <summary>Einzelne Aufgabe spielen/werten.</summary>
    public static async Task<bool> CanPlayAsync(AppDbContext db, WoodpeckerPlan plan, int bookPuzzleId, int bookId, bool isAdmin, CancellationToken ct) =>
        await CourseAccess.CanAccessAsync(db, plan.UserId, bookId, isAdmin, ct)
        || (plan.IsShared && await db.WoodpeckerSetItems.AnyAsync(i => i.PlanId == plan.Id && i.BookPuzzleId == bookPuzzleId && !i.Book!.IsCalculation, ct));

    /// <summary>Kurse, aus denen das Training SATZAUFGABEN zeigen darf (ein geteilter Satz ist immer fest, es kommt nie etwas dazu).</summary>
    public static async Task<HashSet<int>> OpenBooksAsync(AppDbContext db, WoodpeckerPlan plan, bool isAdmin, CancellationToken ct)
    {
        if (plan.IsShared && plan.IsFixedSet) return plan.Books.Select(b => b.BookId).ToHashSet();
        var open = new HashSet<int>();
        foreach (var b in plan.Books)
            if (await CourseAccess.CanAccessAsync(db, plan.UserId, b.BookId, isAdmin, ct)) open.Add(b.BookId);
        return open;
    }
}
