namespace RookHub.Api.Services.Accounts;

/// <summary>
/// Konfiguration der Anmeldung bei „Real Chess Training" (RCT) mit dem RookHub-Konto: <c>Rct:BaseUrl</c> (feste Adresse der
/// RCT-Oberfläche) und <c>Rct:SharedSecret</c> (gemeinsames Geheimnis mit der RCT-API). Fehlt eines, ist der Wert ein
/// Platzhalter oder zu kurz, gibt es die Funktion nicht: <see cref="Load"/> liefert <c>null</c>, die Endpunkte antworten 404.
/// </summary>
public sealed record RctConnectOptions(string BaseUrl, string SharedSecret)
{
    public const string BaseUrlKey = "Rct:BaseUrl";
    public const string SecretKey = "Rct:SharedSecret";
    public const int MinSecretLength = 32;

    /// <summary>Die EINE Rücksprungadresse. Sie steht nur hier fest — der Aufrufer kann keine mitgeben.</summary>
    public string CallbackUrl => BaseUrl + "/auth/rookhub";

    public static RctConnectOptions? Load(IConfiguration config)
    {
        var secret = SecretConfigCheck.Usable(config[SecretKey])?.Trim();
        if (secret is null || secret.Length < MinSecretLength) return null;
        var raw = config[BaseUrlKey]?.Trim().TrimEnd('/');
        // Nur Schema + Host (+ Port): ein Pfad, eine Abfrage oder ein Fragment ergäbe eine kaputte Rücksprungadresse.
        if (string.IsNullOrEmpty(raw) || !Uri.TryCreate(raw, UriKind.Absolute, out var uri)) return null;
        if (uri.Scheme != Uri.UriSchemeHttps && !(uri.Scheme == Uri.UriSchemeHttp && uri.IsLoopback)) return null;
        if (uri.AbsolutePath != "/" || uri.Query.Length > 0 || uri.Fragment.Length > 0 || uri.UserInfo.Length > 0) return null;
        return new RctConnectOptions(uri.GetLeftPart(UriPartial.Authority), secret);
    }
}
