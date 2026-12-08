using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Social;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Sammlungen teilen und Freunde herausfordern (Nutzerwunsch 08.12.2026). Einladen geht nur unter Freunden. Nichts startet
/// ohne Annahme; ein laufendes Training wandert nur mit <c>archiveCurrent</c> ins Archiv (sonst 409 wie beim Anlegen).
/// <para><b>Der Satz ist mit geteilt:</b> wer annimmt (oder „nur speichern“ wählt), kann ALLE Aufgaben spielen, auch ohne den Kurs
/// (<see cref="WoodpeckerLineAccess"/>); vorher sieht er nur Titel, Absender und Anzahl. Der Absender braucht beim Einladen und bei
/// der Annahme eigenen Kurszugang zu den Aufgaben — eine Sammlung aus einer Einladung allein lässt sich nicht weiterteilen.
/// Aussteigen und das Ende der Freundschaft nehmen ein begonnenes Training nicht weg.</para>
/// <para><b>Vergleich</b> nur unter Teilnehmern, die angenommen haben, und nur Zyklen (keine Recaps).</para>
/// </summary>
public class WoodpeckerChallengeService
{
    /// <summary>So lange nach Ablehnen oder Aussteigen keine neue Einladung auf dieselbe Sammlung.</summary>
    public static readonly TimeSpan ReinviteAfter = TimeSpan.FromHours(24);

    private readonly AppDbContext _db;
    private readonly WoodpeckerService _woodpecker;
    private readonly FriendService _friends;
    private readonly NotificationService _notifications;
    private readonly TimeProvider _clock;

    public WoodpeckerChallengeService(AppDbContext db, WoodpeckerService woodpecker, FriendService friends,
        NotificationService notifications, TimeProvider? clock = null)
    {
        _db = db;
        _woodpecker = woodpecker;
        _friends = friends;
        _notifications = notifications;
        _clock = clock ?? TimeProvider.System;
    }

    private DateTime Now => _clock.GetUtcNow().UtcDateTime;

    /// <summary>Freunde auf eine eigene Sammlung einladen; je Sammlung läuft eine Herausforderung, weitere Einladungen kommen dazu
    /// (der Titel bleibt). Unpassende Empfänger werden übersprungen.</summary>
    public async Task<WoodpeckerInviteResultDto> InviteAsync(int userId, bool isAdmin, int collectionId, InviteWoodpeckerDto dto, CancellationToken ct = default)
    {
        await _woodpecker.LoadCollectionAsync(userId, collectionId, ct);
        var title = dto.Title.Trim();
        if (title.Length == 0) throw new DomainValidationException("Enter a name.");
        var shares = await _woodpecker.BookSharesAsync(new List<int> { collectionId }, ct);
        if (shares.Count == 0) throw new DomainValidationException("Choose at least one puzzle.");
        var own = await _woodpecker.PlayableBooksAsync(shares.Select(s => s.BookId), userId, isAdmin, ct);
        if (shares.Any(s => !own.ContainsKey(s.BookId)))
            throw new DomainValidationException("You can only share puzzles from courses you can open yourself.");

        var now = Now;
        var challenge = await _db.WoodpeckerChallenges.Include(c => c.Members)
            .FirstOrDefaultAsync(c => c.OwnerUserId == userId && c.Members.Any(m => m.UserId == userId
                && m.CollectionId == collectionId && m.Status == WoodpeckerMemberStatus.Accepted), ct);
        if (challenge == null)
        {
            // Läuft (oder lief) schon ein Training aus der Sammlung, tritt der Absender damit an.
            var planId = await _db.WoodpeckerPlans.Where(p => p.UserId == userId && p.CollectionId == collectionId)
                .OrderBy(p => p.ArchivedAt != null).ThenByDescending(p => p.Id).Select(p => (int?)p.Id).FirstOrDefaultAsync(ct);
            challenge = new WoodpeckerChallenge { OwnerUserId = userId, Title = title, CreatedAt = now };
            challenge.Members.Add(new WoodpeckerChallengeMember
            {
                UserId = userId, CollectionId = collectionId, PlanId = planId, Status = WoodpeckerMemberStatus.Accepted, InvitedAt = now, RespondedAt = now,
            });
            _db.WoodpeckerChallenges.Add(challenge);
        }

        var ids = dto.UserIds.Distinct().ToList();
        var friends = await _friends.GetAcceptedFriendIdsAsync(userId, ids);
        var invited = new List<int>();
        foreach (var id in ids.Where(id => id != userId && friends.Contains(id)))
        {
            var member = challenge.Members.FirstOrDefault(m => m.UserId == id);
            if (member == null) challenge.Members.Add(member = new WoodpeckerChallengeMember { UserId = id });
            else if (member.Status is WoodpeckerMemberStatus.Pending or WoodpeckerMemberStatus.Accepted || member.RespondedAt > now - ReinviteAfter) continue;
            member.Status = WoodpeckerMemberStatus.Pending;
            member.InvitedAt = now;
            member.RespondedAt = null;
            invited.Add(id);
        }
        if (invited.Count > 0)
        {
            await _db.SaveChangesAsync(ct);
            await _notifications.CreateManyAsync(invited, NotificationType.WoodpeckerChallengeReceived,
                new Dictionary<string, string> { ["username"] = await UsernameAsync(userId, ct) }, "/woodpecker");
        }
        return new WoodpeckerInviteResultDto { Sent = invited.Count, Skipped = ids.Count - invited.Count };
    }

    /// <summary>Offene Einladungen an mich (nur von jetzigen Freunden) und laufende Herausforderungen, ohne Zahlen.</summary>
    public async Task<WoodpeckerChallengesDto> OverviewAsync(int userId, CancellationToken ct = default)
    {
        var invites = await _db.WoodpeckerChallengeMembers.AsNoTracking()
            .Where(m => m.UserId == userId && m.Status == WoodpeckerMemberStatus.Pending)
            .OrderByDescending(m => m.InvitedAt)
            .Select(m => new
            {
                m.ChallengeId, m.Challenge!.Title, m.Challenge.OwnerUserId, From = m.Challenge.Owner!.Username,
                Source = m.Challenge.Members.Where(o => o.UserId == m.Challenge.OwnerUserId).Select(o => o.CollectionId).FirstOrDefault(),
            }).ToListAsync(ct);
        var friends = await _friends.GetAcceptedFriendIdsAsync(userId, invites.Select(i => i.OwnerUserId).Distinct());
        invites = invites.Where(i => i.Source != null && friends.Contains(i.OwnerUserId)).ToList();
        var shares = await _woodpecker.BookSharesAsync(invites.Select(i => i.Source!.Value).Distinct().ToList(), ct);

        var running = await _db.WoodpeckerChallenges.AsNoTracking()
            .Where(c => c.Members.Any(m => m.UserId == userId && m.Status == WoodpeckerMemberStatus.Accepted))
            .OrderByDescending(c => c.CreatedAt).ThenByDescending(c => c.Id)
            .Select(c => new WoodpeckerRunningDto
            {
                Id = c.Id, Title = c.Title, IsOwner = c.OwnerUserId == userId,
                Members = c.Members.Count(m => m.Status == WoodpeckerMemberStatus.Accepted),
            }).ToListAsync(ct);
        return new WoodpeckerChallengesDto
        {
            Invites = invites.Select(i => new WoodpeckerInviteDto
            {
                Id = i.ChallengeId, Title = i.Title, FromUsername = i.From, Count = shares.Where(s => s.CollectionId == i.Source).Sum(s => s.Count),
            }).ToList(),
            Running = running,
        };
    }

    /// <summary>Annehmen: eigene Kopie + Training. 409 <c>woodpecker_active_exists</c> ohne <paramref name="archiveCurrent"/>.</summary>
    public async Task<WoodpeckerPlanDto> AcceptAsync(int userId, int challengeId, bool archiveCurrent,
        CancellationToken ct = default, int utcOffsetMinutes = 0)
    {
        var (member, source) = await LoadInviteAsync(userId, challengeId, ct);
        var plan = await _woodpecker.StartCopyAsync(userId, source, member.Challenge!.Owner!, member.Challenge.Title, archiveCurrent, p =>
        {
            member.Status = WoodpeckerMemberStatus.Accepted;
            member.RespondedAt = Now;
            member.Plan = p;
            member.Collection = p.Collection;
        }, ct, utcOffsetMinutes);
        await _notifications.CreateAsync(member.Challenge.OwnerUserId, NotificationType.WoodpeckerChallengeAccepted,
            new Dictionary<string, string> { ["username"] = await UsernameAsync(userId, ct) }, "/woodpecker");
        return plan;
    }

    /// <summary>Ablehnen; mit <paramref name="keepCollection"/> („nur speichern“) ohne Training und Vergleich, aber mit der Sammlung.</summary>
    public async Task DeclineAsync(int userId, int challengeId, bool keepCollection, CancellationToken ct = default)
    {
        var (member, source) = await LoadInviteAsync(userId, challengeId, ct);
        if (keepCollection) await _woodpecker.AddCopyAsync(userId, source, member.Challenge!.Owner!, member.Challenge.Title, ct);
        member.Status = WoodpeckerMemberStatus.Declined;
        member.RespondedAt = Now;
        await _db.SaveChangesAsync(ct);
    }

    /// <summary>Aussteigen: das Training bleibt, die anderen sehen es nicht mehr. Steigt der Absender aus, verfallen offene
    /// Einladungen; ohne Teilnehmer verschwindet die Herausforderung.</summary>
    public async Task LeaveAsync(int userId, int challengeId, CancellationToken ct = default)
    {
        var challenge = await LoadJoinedAsync(userId, challengeId, ct);
        var me = challenge.Members.First(m => m.UserId == userId);
        (me.Status, me.RespondedAt, me.PlanId, me.CollectionId) = (WoodpeckerMemberStatus.Left, Now, null, null);
        if (challenge.OwnerUserId == userId)
            _db.WoodpeckerChallengeMembers.RemoveRange(challenge.Members.Where(m => m.Status == WoodpeckerMemberStatus.Pending));
        if (challenge.Members.All(m => m.Status != WoodpeckerMemberStatus.Accepted)) _db.WoodpeckerChallenges.Remove(challenge);
        await _db.SaveChangesAsync(ct);
    }

    /// <summary>Vergleich: je Teilnehmer die Zyklen („140 von 500“) und, gegen mich, Quote und Zeit auf den Aufgaben, die wir
    /// im selben Zyklus beide bearbeitet haben.</summary>
    public async Task<WoodpeckerChallengeDetailDto> GetAsync(int userId, int challengeId, CancellationToken ct = default)
    {
        var challenge = await LoadJoinedAsync(userId, challengeId, ct);
        var joined = challenge.Members.Where(m => m.Status == WoodpeckerMemberStatus.Accepted)
            .OrderByDescending(m => m.UserId == userId).ThenBy(m => m.RespondedAt).ToList();
        var dto = new WoodpeckerChallengeDetailDto { Id = challenge.Id, Title = challenge.Title };
        if (challenge.OwnerUserId == userId)
            dto.Pending = challenge.Members.Where(m => m.Status == WoodpeckerMemberStatus.Pending).Select(m => m.User!.Username).Order().ToList();

        Dictionary<int, Dictionary<int, (bool, int)>>? mine = null;
        foreach (var m in joined)
        {
            var member = new WoodpeckerChallengeMemberDto { Username = m.User!.Username, IsMe = m.UserId == userId };
            dto.Members.Add(member);
            if (m.PlanId is not { } planId) continue;
            var plan = await _db.WoodpeckerPlans.AsNoTracking().Include(p => p.Cycles).FirstAsync(p => p.Id == planId, ct);
            var setSize = await _db.WoodpeckerSetItems.CountAsync(i => i.PlanId == planId, ct);
            var cycles = (await _db.WoodpeckerAttempts.AsNoTracking().Where(a => a.PlanId == planId)
                    .Select(a => new { a.Cycle, a.BookPuzzleId, a.Solved, a.TimeSeconds }).ToListAsync(ct))
                .GroupBy(a => a.Cycle).ToDictionary(g => g.Key, g => g.ToDictionary(a => a.BookPuzzleId, a => (a.Solved, a.TimeSeconds)));
            if (member.IsMe) mine = cycles;
            foreach (var c in plan.Cycles.OrderBy(c => c.Number))
            {
                var rows = cycles.GetValueOrDefault(c.Number) ?? new();
                member.Cycles.Add(new WoodpeckerMemberCycleDto
                {
                    Number = c.Number, Total = c.Number == 1 ? plan.FixedSetSize ?? setSize : setSize, Finished = c.FinishedAt != null,
                    Attempted = rows.Count, Solved = rows.Values.Count(r => r.Solved), TimeSeconds = rows.Values.Sum(r => r.TimeSeconds),
                    VersusMe = member.IsMe || mine?.GetValueOrDefault(c.Number) is not { } my ? null : WoodpeckerService.Compare(rows, my),
                });
            }
        }
        return dto;
    }

    private async Task<(WoodpeckerChallengeMember Member, int Source)> LoadInviteAsync(int userId, int challengeId, CancellationToken ct)
    {
        var member = await _db.WoodpeckerChallengeMembers.Include(m => m.Challenge).ThenInclude(c => c!.Owner)
            .FirstOrDefaultAsync(m => m.ChallengeId == challengeId && m.UserId == userId && m.Status == WoodpeckerMemberStatus.Pending, ct);
        var source = member == null ? null : await _db.WoodpeckerChallengeMembers
            .Where(m => m.ChallengeId == challengeId && m.UserId == member.Challenge!.OwnerUserId).Select(m => m.CollectionId).FirstOrDefaultAsync(ct);
        if (member == null || source == null || !await _friends.AreFriendsAsync(userId, member.Challenge!.OwnerUserId))
            throw new NotFoundException("Challenge not found.");
        return (member, source.Value);
    }

    private async Task<WoodpeckerChallenge> LoadJoinedAsync(int userId, int challengeId, CancellationToken ct) =>
        await _db.WoodpeckerChallenges.Include(c => c.Members).ThenInclude(m => m.User)
            .FirstOrDefaultAsync(c => c.Id == challengeId && c.Members.Any(m => m.UserId == userId && m.Status == WoodpeckerMemberStatus.Accepted), ct)
        ?? throw new NotFoundException("Challenge not found.");

    private async Task<string> UsernameAsync(int userId, CancellationToken ct) =>
        await _db.AppUsers.Where(u => u.Id == userId).Select(u => u.Username).FirstOrDefaultAsync(ct) ?? "";
}
