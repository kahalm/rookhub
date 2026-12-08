using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RookHub.Api.Models;

namespace RookHub.Api.Data.Configurations;

// Woodpecker-Training: Plan über Kurse, Zyklen, Satz und Versuche je Zyklus.
// Löschen: Plan geht mit dem Nutzer, alles andere mit dem Plan; Kurs löschen nimmt Kurs-Zeile, Satz und Versuche
// über BookId mit. Der FK auf BookPuzzle ist Restrict (wie CourseAttempt) und wird in BookPuzzleDependents abgeräumt.

internal sealed class WoodpeckerPlanConfiguration : IEntityTypeConfiguration<WoodpeckerPlan>
{
    public void Configure(EntityTypeBuilder<WoodpeckerPlan> e)
    {
        e.HasOne(p => p.User).WithMany().HasForeignKey(p => p.UserId).OnDelete(DeleteBehavior.Cascade);
        e.HasIndex(p => p.UserId);
        // Sammlung löschen lässt das Training unberührt (es hat seinen eigenen Satz).
        e.HasOne(p => p.Collection).WithMany().HasForeignKey(p => p.CollectionId).OnDelete(DeleteBehavior.SetNull);
    }
}

internal sealed class WoodpeckerCollectionConfiguration : IEntityTypeConfiguration<WoodpeckerCollection>
{
    public void Configure(EntityTypeBuilder<WoodpeckerCollection> e)
    {
        e.HasOne(c => c.User).WithMany().HasForeignKey(c => c.UserId).OnDelete(DeleteBehavior.Cascade);
        e.HasIndex(c => c.UserId);
    }
}

internal sealed class WoodpeckerCollectionItemConfiguration : IEntityTypeConfiguration<WoodpeckerCollectionItem>
{
    public void Configure(EntityTypeBuilder<WoodpeckerCollectionItem> e)
    {
        e.HasOne(i => i.Collection).WithMany(c => c.Items).HasForeignKey(i => i.CollectionId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(i => i.Book).WithMany().HasForeignKey(i => i.BookId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(i => i.BookPuzzle).WithMany().HasForeignKey(i => i.BookPuzzleId).OnDelete(DeleteBehavior.Restrict);
        e.HasIndex(i => new { i.CollectionId, i.BookPuzzleId }).IsUnique();
    }
}

internal sealed class WoodpeckerPlanBookConfiguration : IEntityTypeConfiguration<WoodpeckerPlanBook>
{
    public void Configure(EntityTypeBuilder<WoodpeckerPlanBook> e)
    {
        e.HasOne(b => b.Plan).WithMany(p => p.Books).HasForeignKey(b => b.PlanId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(b => b.Book).WithMany().HasForeignKey(b => b.BookId).OnDelete(DeleteBehavior.Cascade);
        e.HasIndex(b => new { b.PlanId, b.BookId }).IsUnique();
    }
}

internal sealed class WoodpeckerCycleConfiguration : IEntityTypeConfiguration<WoodpeckerCycle>
{
    public void Configure(EntityTypeBuilder<WoodpeckerCycle> e)
    {
        e.HasOne(c => c.Plan).WithMany(p => p.Cycles).HasForeignKey(c => c.PlanId).OnDelete(DeleteBehavior.Cascade);
        e.HasIndex(c => new { c.PlanId, c.Number }).IsUnique();
    }
}

internal sealed class WoodpeckerSetItemConfiguration : IEntityTypeConfiguration<WoodpeckerSetItem>
{
    public void Configure(EntityTypeBuilder<WoodpeckerSetItem> e)
    {
        e.HasOne(i => i.Plan).WithMany(p => p.SetItems).HasForeignKey(i => i.PlanId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(i => i.Book).WithMany().HasForeignKey(i => i.BookId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(i => i.BookPuzzle).WithMany().HasForeignKey(i => i.BookPuzzleId).OnDelete(DeleteBehavior.Restrict);
        e.HasIndex(i => new { i.PlanId, i.BookPuzzleId }).IsUnique();
    }
}

internal sealed class WoodpeckerAttemptConfiguration : IEntityTypeConfiguration<WoodpeckerAttempt>
{
    public void Configure(EntityTypeBuilder<WoodpeckerAttempt> e)
    {
        e.HasOne(a => a.Plan).WithMany().HasForeignKey(a => a.PlanId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(a => a.Book).WithMany().HasForeignKey(a => a.BookId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(a => a.BookPuzzle).WithMany().HasForeignKey(a => a.BookPuzzleId).OnDelete(DeleteBehavior.Restrict);
        // Je Zyklus zählt nur der ERSTE Versuch an einer Aufgabe.
        e.HasIndex(a => new { a.PlanId, a.Cycle, a.BookPuzzleId }).IsUnique();
    }
}

internal sealed class WoodpeckerChallengeConfiguration : IEntityTypeConfiguration<WoodpeckerChallenge>
{
    public void Configure(EntityTypeBuilder<WoodpeckerChallenge> e) =>
        e.HasOne(c => c.Owner).WithMany().HasForeignKey(c => c.OwnerUserId).OnDelete(DeleteBehavior.Cascade);
}

internal sealed class WoodpeckerChallengeMemberConfiguration : IEntityTypeConfiguration<WoodpeckerChallengeMember>
{
    public void Configure(EntityTypeBuilder<WoodpeckerChallengeMember> e)
    {
        e.HasOne(m => m.Challenge).WithMany(c => c.Members).HasForeignKey(m => m.ChallengeId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(m => m.User).WithMany().HasForeignKey(m => m.UserId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(m => m.Collection).WithMany().HasForeignKey(m => m.CollectionId).OnDelete(DeleteBehavior.SetNull);
        e.HasOne(m => m.Plan).WithMany().HasForeignKey(m => m.PlanId).OnDelete(DeleteBehavior.SetNull);
        e.HasIndex(m => new { m.ChallengeId, m.UserId }).IsUnique();
        e.HasIndex(m => new { m.UserId, m.Status });
    }
}

internal sealed class WoodpeckerRecapConfiguration : IEntityTypeConfiguration<WoodpeckerRecap>
{
    public void Configure(EntityTypeBuilder<WoodpeckerRecap> e)
    {
        e.HasOne(r => r.Plan).WithMany().HasForeignKey(r => r.PlanId).OnDelete(DeleteBehavior.Cascade);
        e.HasIndex(r => new { r.PlanId, r.Number }).IsUnique();
    }
}

internal sealed class WoodpeckerRecapAttemptConfiguration : IEntityTypeConfiguration<WoodpeckerRecapAttempt>
{
    public void Configure(EntityTypeBuilder<WoodpeckerRecapAttempt> e)
    {
        e.HasOne(a => a.Recap).WithMany(r => r.Attempts).HasForeignKey(a => a.RecapId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(a => a.Book).WithMany().HasForeignKey(a => a.BookId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(a => a.BookPuzzle).WithMany().HasForeignKey(a => a.BookPuzzleId).OnDelete(DeleteBehavior.Restrict);
        e.HasIndex(a => new { a.RecapId, a.BookPuzzleId }).IsUnique();
    }
}

internal sealed class WoodpeckerSolvePointConfiguration : IEntityTypeConfiguration<WoodpeckerSolvePoint>
{
    public void Configure(EntityTypeBuilder<WoodpeckerSolvePoint> e)
    {
        e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(x => x.Book).WithMany().HasForeignKey(x => x.BookId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(x => x.BookPuzzle).WithMany().HasForeignKey(x => x.BookPuzzleId).OnDelete(DeleteBehavior.Restrict);
        e.HasIndex(x => new { x.UserId, x.BookPuzzleId }).IsUnique();
    }
}
