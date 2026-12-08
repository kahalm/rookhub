using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

public enum WoodpeckerMemberStatus
{
    Pending = 0,
    Accepted = 1,
    /// <summary>Abgelehnt oder nur die Sammlung übernommen — für den Absender dasselbe.</summary>
    Declined = 2,
    Left = 3,
}

/// <summary>
/// Herausforderung auf eine <see cref="WoodpeckerCollection"/>: der Absender lädt Freunde ein, wer annimmt, trainiert eine
/// EIGENE Kopie der für ihn spielbaren Aufgaben. Verglichen werden nur angenommene Teilnehmer. Der Titel ist eigener Text
/// des Absenders, nicht der Sammlungsname (der besteht aus Kursnamen, die der Empfänger vielleicht nicht sehen darf).
/// </summary>
public class WoodpeckerChallenge
{
    public int Id { get; set; }
    public int OwnerUserId { get; set; }
    public AppUser? Owner { get; set; }

    [Required, MaxLength(100)]
    public string Title { get; set; } = "";

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public List<WoodpeckerChallengeMember> Members { get; set; } = new();
}

/// <summary>Teilnehmer bzw. Eingeladener; auch der Absender hat eine (angenommene) Zeile.</summary>
public class WoodpeckerChallengeMember
{
    public int Id { get; set; }
    public int ChallengeId { get; set; }
    public WoodpeckerChallenge? Challenge { get; set; }
    public int UserId { get; set; }
    public AppUser? User { get; set; }
    public WoodpeckerMemberStatus Status { get; set; }

    /// <summary>EIGENE Sammlung des Teilnehmers; ein Start daraus hängt das Training an, solange keins verknüpft ist.</summary>
    public int? CollectionId { get; set; }
    public WoodpeckerCollection? Collection { get; set; }
    public int? PlanId { get; set; }
    public WoodpeckerPlan? Plan { get; set; }

    public DateTime InvitedAt { get; set; } = DateTime.UtcNow;
    public DateTime? RespondedAt { get; set; }
}
