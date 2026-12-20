using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RookHub.Api.Models;

namespace RookHub.Api.Data.Configurations;

// Video-Archiv (privat je Konto, 1.178.0): je Konto ein Video je Quelle + Vimeo-Kennung.

internal sealed class UserVideoConfiguration : IEntityTypeConfiguration<UserVideo>
{
    public void Configure(EntityTypeBuilder<UserVideo> e)
    {
        e.HasOne(v => v.User).WithMany().HasForeignKey(v => v.UserId).OnDelete(DeleteBehavior.Cascade);
        e.Property(v => v.Source).HasMaxLength(16);
        e.Property(v => v.VimeoId).HasMaxLength(20);
        e.Property(v => v.Title).HasMaxLength(300);
        e.Property(v => v.CourseId).HasMaxLength(100);
        e.Property(v => v.CourseTitle).HasMaxLength(300);
        e.Property(v => v.ChapterId).HasMaxLength(100);
        e.Property(v => v.ChapterTitle).HasMaxLength(300);
        e.Property(v => v.LessonId).HasMaxLength(100);
        e.Property(v => v.LessonTitle).HasMaxLength(300);
        e.Property(v => v.FileName).HasMaxLength(200);
        e.Property(v => v.SubtitleLangs).HasMaxLength(200);
        e.Property(v => v.Transcript).HasColumnType("mediumtext");
        e.Property(v => v.MarkersJson).HasColumnType("mediumtext");
        e.HasIndex(v => new { v.UserId, v.Source, v.VimeoId }).IsUnique();
        e.HasIndex(v => new { v.UserId, v.Source, v.CourseId });
    }
}
