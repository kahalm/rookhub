using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Accounts;

/// <summary>Stand für die Bestätigungsseite <c>/connect/rct</c>.</summary>
public class RctConnectStatusDto
{
    /// <summary>Funktion eingerichtet (Adresse und Geheimnis gesetzt)?</summary>
    public bool Enabled { get; set; }
    /// <summary>Hat das angemeldete Konto gerade das Recht <c>rct.access</c>?</summary>
    public bool Allowed { get; set; }
    /// <summary>Feste Rücksprungadresse in RCT, für „Abbrechen".</summary>
    public string? CallbackUrl { get; set; }
}

public class RctConnectCodeRequest
{
    [Required, StringLength(128)] public string State { get; set; } = "";
    /// <summary>PKCE S256.</summary>
    [Required, StringLength(43)] public string Challenge { get; set; } = "";
}

public class RctConnectRedirectDto
{
    public string RedirectUrl { get; set; } = "";
}

/// <summary>RCT-API → RookHub: Einmal-Code einlösen.</summary>
public class RctConnectExchangeRequest
{
    [Required, StringLength(128)] public string Code { get; set; } = "";
    [Required, StringLength(128)] public string Verifier { get; set; } = "";
}

/// <summary>Alles, was RCT über ein RookHub-Konto erfährt.</summary>
public class RctIdentityDto
{
    public int UserId { get; set; }
    public string Username { get; set; } = "";
}

/// <summary>RCT-API → RookHub: besteht das Recht noch?</summary>
public class RctConnectAccessRequest
{
    [Range(1, int.MaxValue)] public int UserId { get; set; }
}

public class RctConnectAccessDto
{
    public bool Allowed { get; set; }
}
