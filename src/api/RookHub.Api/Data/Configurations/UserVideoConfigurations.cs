using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RookHub.Api.Models;

namespace RookHub.Api.Data.Configurations;

// Video-Archiv (privat je Konto, 1.178.0): je Konto ein Video je Quelle + Vimeo-Kennung; seit 1.181.0 eine Verknüpfung
// mit der gemeinsamen Datei (VideoFiles, eine je Quelle + Vimeo-Kennung + Spur).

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
        e.HasOne(v => v.File).WithMany().HasForeignKey(v => v.VideoFileId).OnDelete(DeleteBehavior.Restrict);
        e.Property(v => v.MarkersJson).HasColumnType("mediumtext");
        e.HasIndex(v => new { v.UserId, v.Source, v.VimeoId }).IsUnique();
        e.HasIndex(v => new { v.UserId, v.Source, v.CourseId });
    }
}

// Abspielstand je Verknüpfung (1.187.0): Schlüssel = UserVideoId, geht mit der Verknüpfung.
internal sealed class UserVideoProgressConfiguration : IEntityTypeConfiguration<UserVideoProgress>
{
    public void Configure(EntityTypeBuilder<UserVideoProgress> e)
    {
        e.HasKey(p => p.UserVideoId);
        e.Property(p => p.UserVideoId).ValueGeneratedNever();
        e.HasOne(p => p.UserVideo).WithOne().HasForeignKey<UserVideoProgress>(p => p.UserVideoId).OnDelete(DeleteBehavior.Cascade);
    }
}

// Abspielstand in Videos aus geteilten Kursen: je ansehendem Konto und Video des Besitzers, geht mit beiden.
internal sealed class UserVideoSharedProgressConfiguration : IEntityTypeConfiguration<UserVideoSharedProgress>
{
    public void Configure(EntityTypeBuilder<UserVideoSharedProgress> e)
    {
        e.HasKey(p => new { p.UserId, p.UserVideoId });
        e.HasOne(p => p.User).WithMany().HasForeignKey(p => p.UserId).OnDelete(DeleteBehavior.Cascade);
        e.HasOne(p => p.UserVideo).WithMany().HasForeignKey(p => p.UserVideoId).OnDelete(DeleteBehavior.Cascade);
    }
}

// Video-Liste je Konto und Kurs (1.190.0): Schlüssel wie bei UserVideos (Quelle + Kurs-Kennung).
internal sealed class UserCourseVideoListConfiguration : IEntityTypeConfiguration<UserCourseVideoList>
{
    public void Configure(EntityTypeBuilder<UserCourseVideoList> e)
    {
        e.HasOne(l => l.User).WithMany().HasForeignKey(l => l.UserId).OnDelete(DeleteBehavior.Cascade);
        e.Property(l => l.Source).HasMaxLength(16);
        e.Property(l => l.CourseId).HasMaxLength(100);
        e.Property(l => l.CourseTitle).HasMaxLength(300);
        e.Property(l => l.ChaptersJson).HasColumnType("mediumtext");
        e.Property(l => l.ItemsJson).HasColumnType("mediumtext");
        e.HasIndex(l => new { l.UserId, l.Source, l.CourseId }).IsUnique();
    }
}

// Was ein Konto schon zur gemeinsamen Ablage beigetragen hat (1.196.0): 1:1 an seiner Video-Liste, geht mit ihr.
internal sealed class UserCourseVideoReportConfiguration : IEntityTypeConfiguration<UserCourseVideoReport>
{
    public void Configure(EntityTypeBuilder<UserCourseVideoReport> e)
    {
        e.HasKey(r => r.UserCourseVideoListId);
        e.Property(r => r.UserCourseVideoListId).ValueGeneratedNever();
        e.Property(r => r.MarksJson).HasColumnType("mediumtext");
        e.Property(r => r.Version).IsConcurrencyToken();
        e.HasOne(r => r.List).WithOne().HasForeignKey<UserCourseVideoReport>(r => r.UserCourseVideoListId).OnDelete(DeleteBehavior.Cascade);
    }
}

// Gemeinsame Vimeo-Kennungen je Kurs-Stelle (1.196.0). Schlüsselspalten binär verglichen: die Kennungen kommen von Clients, und
// der Vergleich im Dienst (ordinal) muss zum eindeutigen Index passen. LessonId ist '' statt NULL, sonst griffe er nicht.
internal sealed class CourseVideoNumberConfiguration : IEntityTypeConfiguration<CourseVideoNumber>
{
    public void Configure(EntityTypeBuilder<CourseVideoNumber> e)
    {
        e.Property(n => n.Source).HasMaxLength(16).UseCollation("utf8mb4_bin");
        e.Property(n => n.CourseId).HasMaxLength(100).UseCollation("utf8mb4_bin");
        e.Property(n => n.ChapterId).HasMaxLength(100).UseCollation("utf8mb4_bin");
        e.Property(n => n.LessonId).HasMaxLength(100).UseCollation("utf8mb4_bin");
        e.Property(n => n.PreviewVimeoId).HasMaxLength(20);
        e.Property(n => n.FullVimeoId).HasMaxLength(20);
        e.Property(n => n.CandidatesJson).HasColumnType("text");
        e.Property(n => n.Version).IsConcurrencyToken();
        e.HasIndex(n => new { n.Source, n.CourseId, n.ChapterId, n.LessonId }).IsUnique();
    }
}

internal sealed class VideoFileConfiguration : IEntityTypeConfiguration<VideoFile>
{
    public void Configure(EntityTypeBuilder<VideoFile> e)
    {
        e.Property(f => f.Source).HasMaxLength(16);
        e.Property(f => f.VimeoId).HasMaxLength(20);
        e.Property(f => f.FileName).HasMaxLength(200);
        e.Property(f => f.SubtitleLangs).HasMaxLength(200);
        e.Property(f => f.Transcript).HasColumnType("mediumtext");
        e.Property(f => f.ProofSha256).HasMaxLength(64);
        e.HasIndex(f => new { f.Source, f.VimeoId });
    }
}
