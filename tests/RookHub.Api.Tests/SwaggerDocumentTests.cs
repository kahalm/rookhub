using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using RookHub.Api.Startup;
using Swashbuckle.AspNetCore.Swagger;

namespace RookHub.Api.Tests;

public class SwaggerDocumentTests
{
    /// <summary>
    /// /swagger lädt außerhalb von Production das ganze Dokument auf einmal: EIN nicht beschreibbarer Endpunkt (zwei
    /// gleichnamige Typen, doppelte Route) macht daraus ein 500 für alle, ohne dass es im Betrieb auffällt.
    /// </summary>
    [Fact]
    public async Task SwaggerDocument_CanBeGeneratedForAllControllers()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Services.AddRookHubControllers();
        builder.Services.AddControllers().AddApplicationPart(typeof(ControllersSetup).Assembly);
        builder.Services.AddRookHubSwagger();
        await using var app = builder.Build();
        app.MapControllers();

        var document = await app.Services.GetRequiredService<IAsyncSwaggerProvider>().GetSwaggerAsync("v1");

        Assert.Contains("/api/auth/login", document.Paths.Keys);
        Assert.All(document.Components!.Schemas!.Keys, id => Assert.Matches("^[A-Za-z0-9._-]+$", id));
    }
}
