using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RookHub.Api.Models;

namespace RookHub.Api.Data.Configurations;

internal sealed class ExtensionMilestoneConfiguration : IEntityTypeConfiguration<ExtensionMilestone>
{
    public void Configure(EntityTypeBuilder<ExtensionMilestone> e)
    {
        e.HasKey(m => m.UserId);
        e.Property(m => m.UserId).ValueGeneratedNever();
        e.HasOne(m => m.User).WithMany().HasForeignKey(m => m.UserId).OnDelete(DeleteBehavior.Cascade);
        e.HasIndex(m => m.ConnectedAt);
    }
}

internal sealed class ExtensionActivityDayConfiguration : IEntityTypeConfiguration<ExtensionActivityDay>
{
    public void Configure(EntityTypeBuilder<ExtensionActivityDay> e)
    {
        e.HasKey(d => new { d.UserId, d.Day });
        e.HasOne<AppUser>().WithMany().HasForeignKey(d => d.UserId).OnDelete(DeleteBehavior.Cascade);
        e.HasIndex(d => d.Day);
    }
}

internal sealed class ExtensionInstallConfiguration : IEntityTypeConfiguration<ExtensionInstall>
{
    public void Configure(EntityTypeBuilder<ExtensionInstall> e)
    {
        e.HasIndex(i => i.InstallId).IsUnique();
        e.HasIndex(i => i.UserId);
        e.HasOne<AppUser>().WithMany().HasForeignKey(i => i.UserId).OnDelete(DeleteBehavior.SetNull);
    }
}

internal sealed class ExtensionUninstallFeedbackConfiguration : IEntityTypeConfiguration<ExtensionUninstallFeedback>
{
    public void Configure(EntityTypeBuilder<ExtensionUninstallFeedback> e)
    {
        e.HasIndex(f => f.InstallId);
        e.HasIndex(f => f.CreatedAt);
    }
}
