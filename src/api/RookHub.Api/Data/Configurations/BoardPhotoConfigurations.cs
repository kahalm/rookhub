using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RookHub.Api.Models;

namespace RookHub.Api.Data.Configurations;

internal sealed class BoardPhotoReadConfiguration : IEntityTypeConfiguration<BoardPhotoRead>
{
    public void Configure(EntityTypeBuilder<BoardPhotoRead> e)
    {
        // SetNull: die Zeile zählt nicht mehr für das Konto, bleibt aber Teil der Abrechnung.
        e.HasOne(r => r.User).WithMany().HasForeignKey(r => r.UserId).OnDelete(DeleteBehavior.SetNull);
        e.Property(r => r.Model).HasMaxLength(60);
        e.Property(r => r.Error).HasMaxLength(40);
        e.HasIndex(r => new { r.UserId, r.CreatedAt });
    }
}

internal sealed class BoardPhotoMonthConfiguration : IEntityTypeConfiguration<BoardPhotoMonth>
{
    public void Configure(EntityTypeBuilder<BoardPhotoMonth> e)
    {
        e.HasKey(m => m.Month);
        e.Property(m => m.Month).ValueGeneratedNever();
    }
}
