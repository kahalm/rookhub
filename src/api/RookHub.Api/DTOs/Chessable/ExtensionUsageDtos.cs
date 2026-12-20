using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Chessable;

/// <summary><c>POST /api/extension/install</c> (RepCheck ≥ 1.86.0): anonyme Installations-Kennung mit dem Token verknüpfen.</summary>
public class ExtensionInstallInputDto
{
    [MaxLength(64)] public string? InstallId { get; set; }
    [MaxLength(40)] public string? Version { get; set; }
    [MaxLength(40)] public string? Browser { get; set; }
}

/// <summary><c>POST /api/repcheck/uninstall</c> — Abschiedsseite, anonym. Ohne <c>reason</c> = Seite geöffnet.</summary>
public class RepCheckUninstallInputDto
{
    [MaxLength(64)] public string? InstallId { get; set; }
    [MaxLength(40)] public string? Version { get; set; }
    [MaxLength(40)] public string? Browser { get; set; }
    [MaxLength(16)] public string? Lang { get; set; }
    [MaxLength(40)] public string? Reason { get; set; }
    [MaxLength(2000)] public string? Text { get; set; }
}

public class RepCheckFunnelStageDto
{
    public string Key { get; set; } = string.Empty;
    public int Count { get; set; }
}

public class RepCheckFunnelUserDto
{
    public int UserId { get; set; }
    public string Username { get; set; } = string.Empty;
    public bool Guest { get; set; }
    public int? MergedIntoUserId { get; set; }
    public string? Browser { get; set; }
    public DateTime? ConnectedAt { get; set; }
    public DateTime? MarkedAt { get; set; }
    public DateTime? AnalyzeAttemptAt { get; set; }
    public DateTime? AnalyzeAt { get; set; }
    public DateTime? CourseImportAt { get; set; }
    public DateTime? SavedGameAt { get; set; }
    public DateTime? TrainingAt { get; set; }
    public int ActiveDays { get; set; }
    public DateOnly? LastActiveDay { get; set; }
    public bool Active1 { get; set; }
    public bool Active7 { get; set; }
    public bool Active30 { get; set; }
    public DateTime? UninstalledAt { get; set; }
}

public class RepCheckReasonCountDto
{
    public string? Reason { get; set; }
    public int Count { get; set; }
}

public class RepCheckFeedbackDto
{
    public DateTime CreatedAt { get; set; }
    public string? Reason { get; set; }
    public string? Text { get; set; }
    public string? Version { get; set; }
    public string? Browser { get; set; }
    public string? Lang { get; set; }
    public bool Linked { get; set; }
}

public class RepCheckFunnelDto
{
    public DateOnly From { get; set; }
    public DateOnly To { get; set; }
    public int Total { get; set; }
    public List<RepCheckFunnelStageDto> Stages { get; set; } = new();
    public List<RepCheckFunnelUserDto> Users { get; set; } = new();
    public List<RepCheckReasonCountDto> Reasons { get; set; } = new();
    public List<RepCheckFeedbackDto> Feedback { get; set; } = new();
}
