namespace RookHub.Api.Models;

/// <summary>Aktive Rechenzeit eines Kontos in „Real Chess Training“ an EINEM UTC-Tag, von der RCT-API als Tagessumme gemeldet
/// (<c>docs/api/rct-anmeldung.md</c>).</summary>
public class RctTrainingDay
{
    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser? User { get; set; }

    public DateOnly Day { get; set; }
    public int Seconds { get; set; }
    public DateTime UpdatedAt { get; set; }
}
