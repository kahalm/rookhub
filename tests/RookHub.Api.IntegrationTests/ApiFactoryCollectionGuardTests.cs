using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Wächter zu <see cref="ApiFactoryCollection"/>: ein fehlendes Attribut fällt sonst nur gelegentlich im Gesamtlauf auf.
/// Braucht kein MariaDB.
/// </summary>
public class ApiFactoryCollectionGuardTests
{
    [Fact]
    public void EveryClassThatStartsTheApp_IsInTheApiFactoryCollection()
    {
        var withApp = typeof(ApiFactoryCollectionGuardTests).Assembly.GetTypes()
            .Where(type => type.GetInterfaces().Any(i =>
                i.IsGenericType && i.GetGenericTypeDefinition() == typeof(IClassFixture<>)
                && typeof(MariaDbClassFixture).IsAssignableFrom(i.GenericTypeArguments[0])
                && ((MariaDbClassFixture)Activator.CreateInstance(i.GenericTypeArguments[0])!).WithApp))
            .ToList();

        Assert.NotEmpty(withApp);
        Assert.Empty(withApp
            .Where(type => !type.GetCustomAttributesData().Any(a =>
                a.AttributeType == typeof(CollectionAttribute)
                && (string?)a.ConstructorArguments[0].Value == ApiFactoryCollection.Name))
            .Select(type => type.Name));
    }
}
