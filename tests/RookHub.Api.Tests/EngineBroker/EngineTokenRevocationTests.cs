using System.IO.Pipelines;
using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Controllers.EngineBroker;
using RookHub.Api.Data;
using RookHub.Api.DTOs.EngineBroker;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Services.EngineBroker;

namespace RookHub.Api.Tests.EngineBroker;

/// <summary>
/// Widerruf eines Engine-Tokens: die damit angemeldete Engine bekommt keine Arbeit mehr, bis sie sich neu anmeldet; die
/// Registrierung bleibt. Engines anderer oder unbekannter Tokens laufen weiter.
/// </summary>
public class EngineTokenRevocationTests : IDisposable
{
    private const string Secret = "provider-secret-0123456789";
    private const string Start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    private readonly AppDbContext _db;
    private readonly ServiceProvider _sp;
    private readonly LocalBrokerOptions _options = new() { AcquireWait = TimeSpan.FromMilliseconds(100), ProviderTimeout = TimeSpan.FromSeconds(10) };
    private readonly UnknownSelectorThrottle _unknown = new(permitPerMinute: 3);
    private readonly int _userId;
    private EngineHub _hub = null!;
    private EngineSelectorDirectory _directory = null!;

    public EngineTokenRevocationTests()
    {
        var name = Guid.NewGuid().ToString();
        var services = new ServiceCollection();
        services.AddDbContext<AppDbContext>(o => o.UseInMemoryDatabase(name));
        _sp = services.BuildServiceProvider();
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(name).Options);
        var user = new AppUser { Username = "kahalm", PasswordHash = "x" };
        _db.AppUsers.Add(user);
        _db.SaveChanges();
        _userId = user.Id;
        Restart();
    }

    public void Dispose()
    {
        _db.Dispose();
        _sp.Dispose();
        _unknown.Dispose();
        _hub.Dispose();
    }

    /// <summary>Alles, was nur im Speicher steht, neu — wie nach einem Neustart der API.</summary>
    private void Restart()
    {
        _hub?.Dispose();
        _hub = new EngineHub(_options, () => DateTime.UtcNow, startSweeper: false);
        _directory = new EngineSelectorDirectory(_sp.GetRequiredService<IServiceScopeFactory>());
    }

    private ExternalEngineRegistrationService Registrations() =>
        new(_db, _directory, NullLogger<ExternalEngineRegistrationService>.Instance);

    private ApiTokenService Tokens() => new(_db, NullLogger<ApiTokenService>.Instance, null,
        new EngineTokenRevocation(_directory, _hub, NullLogger<EngineTokenRevocation>.Instance));

    private LocalEngineBroker Broker() => new(_hub, _options, NullLogger<LocalEngineBroker>.Instance, _directory);

    private EngineRegistry Registry() => new(_db, null!, null!, _directory, _options);

    private async Task<int> TokenAsync(string scope = ApiTokenService.EngineScope) => (await Tokens().CreateAsync(_userId, "Rechner", scope, null)).Id;

    private async Task<ExternalEngineRegistration> RegisterAsync(int? tokenId, string name = "Heim-PC", string secret = Secret)
    {
        var r = await Registrations().SaveAsync(_userId, null, new ExternalEngineRegistrationRequest
        {
            Name = name, MaxThreads = 8, MaxHash = 1024, Variants = ["chess"], ProviderSecret = secret,
        }, apiTokenId: tokenId);
        return r.Engine!;
    }

    private async Task<int> PollAsync(int? tokenId = null, string secret = Secret)
    {
        var claims = tokenId is null ? [] : new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, _userId.ToString()), new("scope", ApiTokenService.EngineScope),
            new(ApiTokenAuthenticationHandler.TokenIdClaim, tokenId.Value.ToString()),
        };
        var controller = new ExternalEngineController(Registrations(), _options, NullLogger<ExternalEngineController>.Instance, _hub, _directory, _unknown)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity(claims, "Test")) } },
        };
        var result = await controller.Acquire(new EngineAcquireRequest { ProviderSecret = secret }, CancellationToken.None);
        if (result is ObjectResult { StatusCode: 410 } gone)
            Assert.Contains("engine_token_revoked", System.Text.Json.JsonSerializer.Serialize(gone.Value));
        return ((IStatusCodeActionResult)result).StatusCode ?? 200;
    }

    private async Task<ExternalEngineRegistration> RowAsync(string id) => await _db.ExternalEngineRegistrations.AsNoTracking().SingleAsync(r => r.Id == id);

    private static EngineRef Ref(ExternalEngineRegistration r) => new(r.Id, r.Name, 8, 1024, EngineSource.Local,
        Local: new LocalEngineTarget(r.ProviderSelector, ExternalEngineRegistrationService.ToDto(r, "kahalm", withSecret: true)));

    private static EngineWork Work() => new("sess", 4, 512, 1, Start, [], Depth: 20);

    [Fact]
    public async Task Revoke_StopsWork_KeepsRegistration_AcrossRestart_UntilNewSignIn()
    {
        var token = await TokenAsync();
        var engine = await RegisterAsync(token);
        Assert.Equal(204, await PollAsync(token));

        await Tokens().RevokeAsync(_userId, token);

        Assert.Equal(410, await PollAsync());
        var row = await RowAsync(engine.Id);
        Assert.Equal((token, "Heim-PC"), (row.ApiTokenId, row.Name));
        Assert.InRange(row.ProviderSelector.Length, 1, 64);
        Assert.False(Registry().IsOnline(row));
        Assert.Empty(await EngineAvailability.UsableAsync(_db, _userId, [engine.Id], batch: false, null, DateTimeOffset.UtcNow));
        Assert.Equal(503, (await Broker().AnalyseAsync(Ref(row), Work(), default)).StatusCode);

        Restart();
        Assert.Equal(410, await PollAsync());

        // Neu angemeldet — auch mit demselben festen Secret — arbeitet sie sofort wieder.
        var again = await RegisterAsync(await TokenAsync());
        Assert.Equal(engine.Id, again.Id);
        Assert.Equal(204, await PollAsync());
    }

    [Fact]
    public async Task Revoke_LeavesEnginesOfOtherOrUnknownTokensAlone()
    {
        var token = await TokenAsync();
        await RegisterAsync(null, "Unbekannt", "secret-unbekannt-0001");
        await RegisterAsync(await TokenAsync(), "Anderer", "secret-anderer-000001");
        // Angemeldet noch mit dem alten, fragt inzwischen mit einem neueren Token ab.
        await RegisterAsync(token, "Gewechselt", "secret-gewechselt-0001");
        Assert.Equal(204, await PollAsync(await TokenAsync(), "secret-gewechselt-0001"));

        await Tokens().RevokeAsync(_userId, token);

        foreach (var secret in new[] { "secret-unbekannt-0001", "secret-anderer-000001", "secret-gewechselt-0001" })
            Assert.Equal(204, await PollAsync(secret: secret));
    }

    /// <summary>Der gespeicherte Token fehlt noch, der Provider hat ihn beim Abfragen aber schon gezeigt.</summary>
    [Fact]
    public async Task Revoke_KnowsTheTokenSeenAtThePoll()
    {
        var token = await TokenAsync();
        await RegisterAsync(null);
        Assert.Equal(204, await PollAsync(token));
        await Tokens().RevokeAsync(_userId, token);
        Assert.Equal(410, await PollAsync());
    }

    /// <summary>Zwei Registrierungen mit demselben festen Secret: nur die des widerrufenen Tokens bekommt nichts mehr.</summary>
    [Fact]
    public async Task Revoke_SharedSecret_KeepsTheOtherEngineWorking()
    {
        var token = await TokenAsync();
        var revoked = await RegisterAsync(token, "A");
        var other = await RegisterAsync(await TokenAsync(), "B");

        await Tokens().RevokeAsync(_userId, token);

        Assert.Equal(204, await PollAsync());
        Assert.Equal(503, (await Broker().AnalyseAsync(Ref(await RowAsync(revoked.Id)), Work(), default)).StatusCode);
        Assert.False(ProviderSecrets.IsRevoked((await RowAsync(other.Id)).ProviderSelector));
    }

    /// <summary>Dasselbe, wenn beide Rechner schon abgefragt haben: wer zuletzt kam und ob der Stand schon gespeichert ist, ändert
    /// nichts. Danach lässt sich auch der zweite Token widerrufen.</summary>
    [Theory]
    [InlineData(true, false)]
    [InlineData(false, false)]
    [InlineData(true, true)]
    [InlineData(false, true)]
    public async Task Revoke_SharedSecret_AfterPollsOfBoth_StopsExactlyTheRevokedOne(bool revokedPollsLast, bool flushed)
    {
        var (tokenA, tokenB) = (await TokenAsync(), await TokenAsync());
        var a = await RegisterAsync(tokenA, "A");
        var b = await RegisterAsync(tokenB, "B");
        foreach (var t in revokedPollsLast ? new[] { tokenB, tokenA } : [tokenA, tokenB]) Assert.Equal(204, await PollAsync(t));
        if (flushed) await FlushAsync();

        await Tokens().RevokeAsync(_userId, tokenA);
        await FlushAsync();

        Assert.True(ProviderSecrets.IsRevoked((await RowAsync(a.Id)).ProviderSelector));
        var other = await RowAsync(b.Id);
        Assert.False(ProviderSecrets.IsRevoked(other.ProviderSelector));
        Assert.Equal(tokenB, other.ApiTokenId);
        Assert.Equal(204, await PollAsync());

        await Tokens().RevokeAsync(_userId, tokenB);
        Assert.Equal(410, await PollAsync());
    }

    private Task FlushAsync() => new EngineBrokerMaintenanceService(_sp.GetRequiredService<IServiceScopeFactory>(), _directory, _hub, _options,
        NullLogger<EngineBrokerMaintenanceService>.Instance).FlushLastSeenAsync(CancellationToken.None);

    /// <summary>Verschwindet die Token-Zeile ohne Widerruf (Passwort geändert, Gastkonto übernommen), läuft die Engine weiter.</summary>
    [Fact]
    public async Task TokenRowGoneOrExpired_WithoutRevocation_KeepsWorking()
    {
        var token = await TokenAsync();
        await RegisterAsync(token);
        _db.UserApiTokens.Remove(await _db.UserApiTokens.SingleAsync(t => t.Id == token));
        await _db.SaveChangesAsync();
        Restart();
        Assert.Equal(204, await PollAsync());
    }

    [Fact]
    public async Task Revoke_WaitingRequest_IsAnsweredAtOnce()
    {
        var token = await TokenAsync();
        var engine = await RegisterAsync(token);
        Assert.Equal(204, await PollAsync(token));
        var session = Broker().AnalyseAsync(Ref(engine), Work(), default);

        await Tokens().RevokeAsync(_userId, token);

        var result = await session.WaitAsync(TimeSpan.FromSeconds(5));   // nicht erst nach ProviderTimeout
        Assert.Equal((503, LocalEngineBroker.ReasonUnreachable), (result.StatusCode, result.Error));
    }

    [Fact]
    public async Task Revoke_RunningUpload_EndsWithTheLastState()
    {
        var token = await TokenAsync();
        var engine = await RegisterAsync(token);
        Assert.Equal(204, await PollAsync(token));
        var pending = Broker().AnalyseAsync(Ref(engine), Work(), default);
        var job = _hub.TakeOngoing((await _hub.AcquireAsync(engine.ProviderSelector, TimeSpan.FromSeconds(5), default))!.Id!)!;
        using var lease = _hub.TrackUpload(job);
        var pipe = new Pipe();
        var upload = EngineUploadPump.RunAsync(job, pipe.Reader.AsStream(), CancellationToken.None, NullLogger.Instance);
        await using var session = await pending;
        await pipe.Writer.WriteAsync(Encoding.UTF8.GetBytes("info depth 5 score cp 20 nodes 100 time 10 nps 1000 pv e2e4\n"));

        await Tokens().RevokeAsync(_userId, token);

        Assert.Equal(UploadOutcome.ProviderGone, (await upload.WaitAsync(TimeSpan.FromSeconds(5))).Outcome);
        using var reader = new StreamReader(session.Ndjson!);
        Assert.NotNull(await reader.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(5)));
        await reader.ReadToEndAsync().WaitAsync(TimeSpan.FromSeconds(5));   // der Strom endet
    }
}
