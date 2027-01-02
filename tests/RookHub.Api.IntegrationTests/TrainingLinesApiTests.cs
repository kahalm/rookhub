using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.DependencyInjection;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Prep;
using Xunit;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Trainingslinien gegen einen Gegner (2026-10-07) durch die ECHTE Pipeline gegen MariaDB: Prep-Endpunkt hinter <c>prep.view</c>,
/// Liga-Endpunkt hinter <c>league.view</c> (beide 401 ohne Anmeldung, 403 ohne Recht), ein fremdes oder nicht freigegebenes
/// Repertoire 404, und über einen Teilen-Link gibt es den Endpunkt nicht. FIDE-IDs im 99xxxx-Bereich.
/// </summary>
[Collection(ApiFactoryCollection.Name)]
public class TrainingLinesApiTests(TrainingLinesFixture fixture) : IAsyncLifetime, IClassFixture<TrainingLinesFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static string Game(string white, string black, string moves, string date, string? whiteFide = null, string? blackFide = null) =>
        $"[Event \"Open Schwaz\"]\n[Site \"Schwaz\"]\n[Date \"{date}\"]\n[Round \"1\"]\n[White \"{white}\"]\n[Black \"{black}\"]\n[Result \"1-0\"]\n"
        + (whiteFide is null ? "" : $"[WhiteFideId \"{whiteFide}\"]\n") + (blackFide is null ? "" : $"[BlackFideId \"{blackFide}\"]\n")
        + "\n" + moves + " 1-0\n\n";

    private async Task<(int Id, string Jwt)> UserAsync(string name, params string[] permissions)
    {
        using var scope = fixture.Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var user = new AppUser { Username = name, PasswordHash = BCrypt.Net.BCrypt.HashPassword("egal-egal-2026") };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        if (permissions.Length > 0)
        {
            var role = new Role { Key = "r-" + name, Name = "Rolle " + name };
            foreach (var p in permissions) role.Permissions.Add(new RolePermission { Permission = p });
            db.Roles.Add(role);
            await db.SaveChangesAsync();
            db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = role.Id });
            await db.SaveChangesAsync();
        }
        return (user.Id, (await scope.ServiceProvider.GetRequiredService<AuthService>().IssueTokenAsync(user)).Token);
    }

    private async Task<int> RepertoireAsync(int userId, string pgn, bool forExtension = true)
    {
        await using var db = fixture.Schema.NewContext();
        var rep = new Repertoire { UserId = userId, Name = "Rep " + userId, UseForPreparation = forExtension, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
        db.Repertoires.Add(rep);
        await db.SaveChangesAsync();
        db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "r.pgn", PgnContent = pgn, FileSize = pgn.Length });
        await db.SaveChangesAsync();
        return rep.Id;
    }

    private HttpClient Client(string? jwt)
    {
        var c = fixture.Factory.CreateClient();
        if (jwt is not null) c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", jwt);
        return c;
    }

    private const string Najdorf = "[Event \"x\"]\n[Black \"Sizilianisch\"]\n\n1. e4 c5 2. Nf3 d6 3. d4 *\n\n"
                                   + "[Event \"x\"]\n[Black \"Sizilianisch\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 *\n";

    [MySqlFact]
    public async Task Prep_RightsAndOwnership_AndTheRanking()
    {
        // Gegner 990101 hat Schwarz gespielt: zweimal 1...c5, einmal 1...e5
        var pgn = Game("Huber, Franz", "Gegner, Gerd", "1. e4 c5 2. Nf3 d6 3. d4 cxd4", "2024.05.17", blackFide: "990101")
                  + Game("Mair, Josef", "Gegner, Gerd", "1. e4 c5 2. Nf3 d6 3. Bb5+", "2023.03.01", blackFide: "990101")
                  + Game("Pichler, Anna", "Gegner, Gerd", "1. e4 e5 2. Nf3 Nc6 3. Bc4", "2022.01.01", blackFide: "990101");
        await using (var db = fixture.Schema.NewContext())
            await new PrepImportService(db).ImportChunkAsync(PrepSources.Mega, 0, 0, pgn, default);
        int id;
        await using (var db = fixture.Schema.NewContext()) id = db.PrepPlayers.Single(p => p.FideId == "990101").Id;

        var (viewerId, viewerJwt) = await UserAsync("leser", Permissions.PrepView);
        var (_, plainJwt) = await UserAsync("ohne");
        var (_, leagueJwt) = await UserAsync("liga", Permissions.LeagueView);
        var (otherId, _) = await UserAsync("anderer", Permissions.PrepView);
        var mine = await RepertoireAsync(viewerId, Najdorf);
        var off = await RepertoireAsync(viewerId, Najdorf, forExtension: false);
        var foreign = await RepertoireAsync(otherId, Najdorf);

        var url = $"/api/prep/player/{id}/training-lines";
        using (var anonymous = Client(null)) Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync(url)).StatusCode);
        using (var plain = Client(plainJwt)) Assert.Equal(HttpStatusCode.Forbidden, (await plain.GetAsync(url)).StatusCode);
        using (var league = Client(leagueJwt)) Assert.Equal(HttpStatusCode.Forbidden, (await league.GetAsync(url)).StatusCode);

        using var viewer = Client(viewerJwt);
        Assert.Equal(HttpStatusCode.NotFound, (await viewer.GetAsync($"{url}?repertoire={foreign}")).StatusCode);
        // eigenes, nicht markiertes Repertoire ausdrücklich verlangt: wird gerechnet (Trainer eines „Prep: …"-Repertoires, 0.894.5)
        Assert.Equal(HttpStatusCode.OK, (await viewer.GetAsync($"{url}?repertoire={off}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await viewer.GetAsync("/api/prep/player/987654321/training-lines")).StatusCode);

        var r = JsonNode.Parse(await viewer.GetStringAsync(url))!;
        Assert.Equal(mine, Assert.Single(r["repertoires"]!.AsArray())!["id"]!.GetValue<int>());
        Assert.Null(r["repertoire"]);                                 // ohne Wahl: alle markierten
        Assert.Equal(mine, r["lines"]![0]!["repertoireId"]!.GetValue<int>());
        Assert.Equal("w", r["color"]!.GetValue<string>());
        Assert.Equal(3, r["games"]!.GetValue<int>());
        var lines = r["lines"]!.AsArray();
        Assert.Equal("c5", lines[0]!["moves"]![1]!.GetValue<string>());
        Assert.Equal(2.0 / 3, lines[0]!["probability"]!.GetValue<double>(), 4);
        Assert.Equal(2, lines[0]!["reached"]!.GetValue<int>());
        Assert.Equal(2024, lines[0]!["lastYear"]!.GetValue<int>());
        Assert.Equal(1.0 / 3, lines[1]!["probability"]!.GetValue<double>(), 4);
    }

    [MySqlFact]
    public async Task League_RightsAndOwnership_NoShareLinkVariant()
    {
        await using (var db = fixture.Schema.NewContext())
        {
            db.LeaguePlayerProfiles.Add(new LeaguePlayerProfile
            {
                FideId = "990102", Name = "Gegner, Gerd", GameCount = 1, UpdatedAt = DateTime.UtcNow,
                Pgn = Game("Huber, Franz", "Gegner, Gerd", "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6", "2025.02.01", blackFide: "990102"),
            });
            await db.SaveChangesAsync();
        }
        var (readerId, readerJwt) = await UserAsync("ligaleser", Permissions.LeagueView);
        var (_, prepJwt) = await UserAsync("nurprep", Permissions.PrepView);
        var (otherId, _) = await UserAsync("fremder", Permissions.LeagueView);
        await RepertoireAsync(readerId, Najdorf);
        var foreign = await RepertoireAsync(otherId, Najdorf);

        const string url = "/api/league/player/990102/training-lines";
        using (var anonymous = Client(null))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync(url)).StatusCode);
            // über einen Teilen-Link gibt es den Endpunkt nicht (es gäbe auch kein Repertoire)
            Assert.Equal(HttpStatusCode.NotFound, (await anonymous.GetAsync("/api/league/s/irgendein-token/player/990102/training-lines")).StatusCode);
        }
        using (var prep = Client(prepJwt)) Assert.Equal(HttpStatusCode.Forbidden, (await prep.GetAsync(url)).StatusCode);

        using var reader = Client(readerJwt);
        Assert.Equal(HttpStatusCode.NotFound, (await reader.GetAsync($"{url}?repertoire={foreign}")).StatusCode);
        var r = JsonNode.Parse(await reader.GetStringAsync(url))!;
        Assert.Equal(1, r["games"]!.GetValue<int>());
        var lines = r["lines"]!.AsArray();
        Assert.Equal("e5", lines[0]!["moves"]![1]!.GetValue<string>());
        Assert.Equal(1.0, lines[0]!["probability"]!.GetValue<double>(), 4);
        Assert.Equal(2025, lines[0]!["lastYear"]!.GetValue<int>());
        // seine Partie geht 1...e5 — die Sizilianisch-Linie widerspricht seinem ersten Zug und fehlt (1.023.0)
        Assert.Single(lines);
        Assert.Equal(1, r["excludedFirstMove"]!.GetValue<int>());
    }

    [MySqlFact]
    public async Task TrainingRepertoire_Prep_And_League_CreateThenReplace_RightsAsForTheList()
    {
        var pgn = Game("Huber, Franz", "Gegner, Gerd", "1. e4 c5 2. Nf3 d6 3. d4 cxd4", "2024.05.17", blackFide: "990103");
        await using (var db = fixture.Schema.NewContext())
        {
            await new PrepImportService(db).ImportChunkAsync(PrepSources.Mega, 0, 0, pgn, default);
            db.LeaguePlayerProfiles.Add(new LeaguePlayerProfile { FideId = "990103", Name = "Gegner, Gerd", GameCount = 1, UpdatedAt = DateTime.UtcNow, Pgn = pgn });
            await db.SaveChangesAsync();
        }
        int id;
        await using (var db = fixture.Schema.NewContext()) id = db.PrepPlayers.Single(p => p.FideId == "990103").Id;
        var (userId, jwt) = await UserAsync("anleger", Permissions.PrepView, Permissions.LeagueView);
        var (_, plainJwt) = await UserAsync("ohnerecht");
        var (otherId, _) = await UserAsync("andererr", Permissions.PrepView);
        var source = await RepertoireAsync(userId, Najdorf);
        var foreign = await RepertoireAsync(otherId, Najdorf);

        var prepUrl = $"/api/prep/player/{id}/training-repertoire";
        const string leagueUrl = "/api/league/player/990103/training-repertoire";
        using (var anonymous = Client(null))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsJsonAsync(prepUrl, new { })).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsJsonAsync(leagueUrl, new { })).StatusCode);
            var share = await anonymous.PostAsJsonAsync("/api/league/s/irgendein-token/player/990103/training-repertoire", new { });
            Assert.True(share.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.MethodNotAllowed, share.StatusCode.ToString());
        }
        using (var plain = Client(plainJwt))
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await plain.PostAsJsonAsync(prepUrl, new { })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await plain.PostAsJsonAsync(leagueUrl, new { })).StatusCode);
        }

        using var me = Client(jwt);
        Assert.Equal(HttpStatusCode.NotFound, (await me.PostAsJsonAsync(prepUrl, new { repertoire = foreign })).StatusCode);

        var first = JsonNode.Parse(await (await me.PostAsJsonAsync(prepUrl, new { repertoire = source, source = "board" })).Content.ReadAsStringAsync())!;
        var year = DateTime.UtcNow.Year;
        Assert.Equal($"Prep: Gegner, Gerd {year}", first["name"]!.GetValue<string>());
        Assert.Equal(1, first["lines"]!.GetValue<int>());      // die 1…e5-Linie widerspricht seinem ersten Zug (1…c5, 1.023.0)
        Assert.False(first["replaced"]!.GetValue<bool>());
        var newId = first["id"]!.GetValue<int>();

        // derselbe Name über LeagueHub, ohne replace: 409 exists (mit Id und Name), nichts geschrieben
        var conflict = await me.PostAsJsonAsync(leagueUrl, new { repertoire = source });
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
        var c409 = JsonNode.Parse(await conflict.Content.ReadAsStringAsync())!;
        Assert.Equal("exists", c409["reason"]!.GetValue<string>());
        Assert.Equal(newId, c409["id"]!.GetValue<int>());
        Assert.Equal(first["name"]!.GetValue<string>(), c409["name"]!.GetValue<string>());
        // dasselbe über die Spielervorbereitung
        Assert.Equal(HttpStatusCode.Conflict, (await me.PostAsJsonAsync(prepUrl, new { repertoire = source, source = "board" })).StatusCode);
        // mit replace: ersetzt, kein zweites
        var res = await me.PostAsJsonAsync(leagueUrl, new { repertoire = source, replace = true });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var second = JsonNode.Parse(await res.Content.ReadAsStringAsync())!;
        Assert.Equal(newId, second["id"]!.GetValue<int>());
        Assert.True(second["replaced"]!.GetValue<bool>());
        await using var check = fixture.Schema.NewContext();
        var rep = check.Repertoires.Single(r => r.Id == newId);
        Assert.Equal(userId, rep.UserId);
        Assert.False(rep.UseForPreparation);
        Assert.Equal(1, check.RepertoireFiles.Count(f => f.RepertoireId == newId));
        Assert.Equal(1, check.Repertoires.Count(r => r.UserId == userId && r.Name.StartsWith("Prep:")));

        // Schutz: das NEUE Repertoire als Quelle (angehakt) würde sich selbst überschreiben → 400 sameRepertoire
        var prepRep = check.Repertoires.Single(r => r.Id == newId);
        prepRep.UseForPreparation = true;
        await check.SaveChangesAsync();
        var same = await me.PostAsJsonAsync(prepUrl, new { repertoire = newId });
        Assert.Equal(HttpStatusCode.BadRequest, same.StatusCode);
        Assert.Equal("sameRepertoire", JsonNode.Parse(await same.Content.ReadAsStringAsync())!["reason"]!.GetValue<string>());
    }
}

public sealed class TrainingLinesFixture() : MariaDbClassFixture("trln", withApp: true);
