using System.Security.Claims;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.Ebooks;
using RookHub.Api.Services.TrainingVideos;
using RookHub.Api.Services.UserVideos;

namespace RookHub.Api.Tests.Accounts;

/// <summary>Datei-Ausweise (E-Books, eigene Videos, Trainerstunden) gelten so lange wie die Anmeldung, aus der sie stammen.</summary>
public sealed class FileAccessTicketsTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    public void Dispose() => _db.Dispose();

    private async Task<AppUser> UserAsync(string? stamp = "s1")
    {
        var u = new AppUser { Username = "u" + Guid.NewGuid().ToString("N")[..8], PasswordHash = "h", SecurityStamp = stamp };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u;
    }

    private static ClaimsPrincipal Principal(params (string Type, string Value)[] claims) =>
        new(new ClaimsIdentity(claims.Select(c => new Claim(c.Type, c.Value)), "Test"));

    /// <summary>Ausgeben und wieder lesen — bei allen drei Ausweis-Arten derselbe Inhaber.</summary>
    private static FileAccessHolder RoundTrip(FileAccessHolder holder)
    {
        var provider = new EphemeralDataProtectionProvider();
        var (ebooks, videos, training) = (new EbookAccessTokens(provider), new UserVideoAccessTokens(provider), new TrainingVideoAccessTokens(provider));
        Assert.True(ebooks.TryRead(ebooks.Issue(holder.UserId, holder).Token, out var caller, out var a));
        Assert.Equal(holder.UserId, caller.UserId);
        Assert.True(videos.TryRead(videos.Issue(holder).Token, out var b));
        Assert.True(training.TryRead(training.Issue(holder).Token, out var c));
        Assert.Equal(a, b);
        Assert.Equal(a, c);
        return a;
    }

    [Theory]
    [InlineData("stamp")]
    [InlineData("lock")]
    [InlineData("delete")]
    public async Task Ticket_EndsWithTheLogin(string what)
    {
        var u = await UserAsync();
        var ticket = RoundTrip(await FileAccessTickets.HolderAsync(_db, Principal(), u.Id));
        Assert.Equal(new FileAccessUser(u.Id, false), await FileAccessTickets.FindAsync(_db, ticket));

        if (what == "stamp") u.SecurityStamp = "s2";
        if (what == "lock") u.LockedUntil = DateTime.UtcNow.AddHours(1);
        if (what == "delete") u.DeletedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        Assert.Null(await FileAccessTickets.FindAsync(_db, ticket));
    }

    [Fact]
    public async Task Ticket_ExpiredLock_OrAccountWithoutStamp_StaysValid()
    {
        var u = await UserAsync(stamp: null);
        u.LockedUntil = DateTime.UtcNow.AddHours(-1);
        await _db.SaveChangesAsync();
        Assert.NotNull(await FileAccessTickets.FindAsync(_db, RoundTrip(await FileAccessTickets.HolderAsync(_db, Principal(), u.Id))));
        Assert.NotNull(await FileAccessTickets.FindAsync(_db, RoundTrip(u.Id)));   // Ausweis ohne Anmeldestand
    }

    [Fact]
    public async Task Ticket_FromAnApiToken_EndsWithThatToken()
    {
        var u = await UserAsync();
        var token = new UserApiToken { UserId = u.Id, Name = "RepCheck (Chrome)", TokenHash = "x", Prefix = "rkh_", Scope = "extension", CreatedAt = DateTime.UtcNow };
        _db.UserApiTokens.Add(token);
        await _db.SaveChangesAsync();
        var ticket = RoundTrip(await FileAccessTickets.HolderAsync(_db,
            Principal((ApiTokenAuthenticationHandler.TokenIdClaim, token.Id.ToString())), u.Id));
        Assert.NotNull(await FileAccessTickets.FindAsync(_db, ticket));

        _db.UserApiTokens.Remove(token);
        await _db.SaveChangesAsync();
        Assert.Null(await FileAccessTickets.FindAsync(_db, ticket));
    }

    /// <summary>Ein Ausweis aus einem Einstieg in ein fremdes Konto läuft nicht länger als der Einstieg.</summary>
    [Fact]
    public async Task Ticket_WhileImpersonating_EndsWithTheSession()
    {
        var u = await UserAsync();
        var end = DateTimeOffset.UtcNow.AddMinutes(30);
        var holder = await FileAccessTickets.HolderAsync(_db, Principal(("imp", "7"), ("exp", end.ToUnixTimeSeconds().ToString())), u.Id);

        var (_, expires) = new UserVideoAccessTokens(new EphemeralDataProtectionProvider()).Issue(holder);

        Assert.Equal(end.ToUnixTimeSeconds(), new DateTimeOffset(expires).ToUnixTimeSeconds());
    }
}
