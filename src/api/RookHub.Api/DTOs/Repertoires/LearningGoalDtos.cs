using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Repertoires;

public record LearningGoalRepertoireDto(int Id, string Name);

/// <summary>Lernziel. <c>StartDay</c>/<c>DueDay</c> = Kalendertage des Nutzers, <c>Weekdays</c> = Bits ab Montag.</summary>
public record LearningGoalDto(int Id, List<LearningGoalRepertoireDto> Repertoires, DateOnly StartDay, DateOnly? DueDay, int? LinesPerDay, int Weekdays);

/// <summary>Genau eines von <see cref="DueDay"/> und <see cref="LinesPerDay"/>.</summary>
public class LearningGoalRequest
{
    [Required, MinLength(1), MaxLength(50)]
    public List<int> RepertoireIds { get; set; } = new();

    public DateOnly StartDay { get; set; }
    public DateOnly? DueDay { get; set; }

    [Range(1, 200)]
    public int? LinesPerDay { get; set; }

    [Range(1, 127)]
    public int Weekdays { get; set; } = 127;
}
