using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Club;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Club;

namespace RookHub.Api.Tests.Club;

/// <summary>
/// Zwei Trainer bearbeiten dieselbe Einheit: wer den Stand mitschickt, von dem er ausging, schreibt nur seine eigenen
/// Änderungen; haben beide dasselbe verschieden geändert, gibt es 409 und nichts wird gespeichert.
/// </summary>
public class ClubSessionMergeTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private int _group, _session, _anna, _ben;

    public void Dispose() => _db.Dispose();

    private ClubService Svc() => new(_db, () => new DateTime(2026, 9, 30, 12, 0, 0, DateTimeKind.Utc));
    private static ClubActor Manager() => new(1, true, false);

    /// <summary>Die geladene Einheit: Thema „Gabel“, Anna da, Ben nicht.</summary>
    private async Task<ClubSessionBaseDto> LoadedAsync()
    {
        _group = (await Svc().CreateGroupAsync(Manager(), new ClubGroupInputDto { Name = "Anfänger" })).Id;
        _anna = (await Svc().CreateMemberAsync(Manager(), new ClubMemberInputDto { FirstName = "Anna", LastName = "Auer", GroupIds = [_group] })).Id;
        _ben = (await Svc().CreateMemberAsync(Manager(), new ClubMemberInputDto { FirstName = "Ben", LastName = "Berger", GroupIds = [_group] })).Id;
        var s = await Svc().SaveSessionAsync(Manager(), _group, Input("Gabel", null, "present", "absent"));
        _session = s.Id;
        return new ClubSessionBaseDto { Date = s.Date, Topic = s.Topic, Notes = s.Notes, Attendance = s.Attendance };
    }

    private ClubSessionInputDto Input(string? topic, string? notes, string? anna, string? ben, ClubSessionBaseDto? from = null) => new()
    {
        Date = "2026-09-25", Topic = topic, Notes = notes, Base = from,
        Attendance = [new() { MemberId = _anna, Status = anna }, new() { MemberId = _ben, Status = ben }],
    };

    private Task<ClubSessionDetailDto> SaveAsync(ClubSessionInputDto input) => Svc().SaveSessionAsync(Manager(), _group, input, _session);

    private async Task<(string?, string?, string?, string?)> StoredAsync()
    {
        _db.ChangeTracker.Clear();
        var s = await Svc().GetSessionAsync(Manager(), _session);
        string? Of(int id) => s.Attendance.FirstOrDefault(a => a.MemberId == id)?.Status;
        return (s.Topic, s.Notes, Of(_anna), Of(_ben));
    }

    [Fact]
    public async Task TwoTrainers_DifferentChanges_BothSurvive()
    {
        var loaded = await LoadedAsync();
        await SaveAsync(Input("Gabel", null, "present", "present", loaded));                       // A: Ben kam noch

        var merged = await SaveAsync(Input("Gabel", "Arbeitsblatt 3", "absent", "absent", loaded)); // B: Bericht, Anna war weg

        Assert.Equal(("Gabel", "Arbeitsblatt 3", "absent", "present"), await StoredAsync());
        Assert.Equal((1, 1), (merged.Present, merged.Absent));
    }

    [Fact]
    public async Task TwoTrainers_SameChangeDifferently_IsAConflict_NothingIsSaved()
    {
        var loaded = await LoadedAsync();
        await SaveAsync(Input("Spieß", null, "present", "absent", loaded));

        var ex = await Assert.ThrowsAsync<ConflictException>(() => SaveAsync(Input("Fesselung", "neu", "absent", "absent", loaded)));

        Assert.Contains("Thema", ex.Message);
        Assert.Equal(("Spieß", null, "present", "absent"), await StoredAsync());
    }

    [Fact]
    public async Task SameChangeOnBothSides_IsNoConflict()
    {
        var loaded = await LoadedAsync();
        await SaveAsync(Input("Spieß", null, "present", "present", loaded));
        await SaveAsync(Input("Spieß", null, "present", "present", loaded));
        Assert.Equal(("Spieß", null, "present", "present"), await StoredAsync());
    }

    /// <summary>Beide haben die leere Liste des Tages geöffnet, einer war schneller: „nicht da“ ohne Tipp ist die Vorgabe der
    /// Liste und nimmt dem anderen keinen Haken weg.</summary>
    [Fact]
    public async Task StartedFromAnEmptyList_KeepsTheTicksOfTheOther()
    {
        await LoadedAsync();
        await SaveAsync(Input(null, null, "absent", "present", new ClubSessionBaseDto()));
        Assert.Equal(("Gabel", null, "present", "present"), await StoredAsync());
    }

    [Fact]
    public async Task WithoutTheLoadedState_TheInputCountsAsAWhole()
    {
        var loaded = await LoadedAsync();
        await SaveAsync(Input("Spieß", "Bericht", "present", "present", loaded));
        await SaveAsync(Input("Gabel", null, "present", null));
        Assert.Equal(("Gabel", null, "present", null), await StoredAsync());
    }

    /// <summary>Jemand hat die Einheit inzwischen auf einen anderen Tag gelegt — eine Änderung an den Haken legt sie nicht zurück.</summary>
    [Fact]
    public async Task MovedMeanwhile_StaysOnTheNewDay()
    {
        var loaded = await LoadedAsync();
        await Svc().SaveSessionAsync(Manager(), _group, new ClubSessionInputDto { Date = "2026-09-26", Topic = "Gabel", Base = loaded,
            Attendance = loaded.Attendance }, _session);
        var saved = await SaveAsync(Input("Gabel", null, "present", "present", loaded));
        Assert.Equal("2026-09-26", saved.Date);
    }
}
