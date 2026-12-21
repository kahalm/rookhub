using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Accounts;

/// <summary>
/// Regeln für ein NEU gesetztes Passwort (Registrierung, Ändern, Reset) — Login prüft weiter nichts,
/// Altbestand bleibt also nutzbar. FALLE: die frühere Untergrenze von 4 Zeichen erlaubte vierstellige
/// PINs; der gesamte Raum (10 000 Kombinationen) ist online durchprobierbar, denn der Auth-Rate-Limiter
/// bremst nur pro IP, nicht pro Konto. Bewusst weiterhin OHNE Zeichenklassen-Zwang: nur Länge plus
/// Ausschluss der Allerweltspasswörter, die ein Wörterbuch-Angriff zuerst durchgeht.
/// </summary>
[AttributeUsage(AttributeTargets.Property)]
public sealed class PasswordPolicyAttribute : ValidationAttribute
{
    public const int MinimumLength = 8;

    private static readonly HashSet<string> Common = new(StringComparer.OrdinalIgnoreCase)
    {
        "password", "password1", "password123", "passwort", "passwort1", "12345678", "123456789",
        "1234567890", "qwertyui", "qwerty123", "qwertz123", "iloveyou", "letmein1", "welcome1",
        "abc12345", "admin123", "sunshine", "princess", "football", "baseball", "dragon12",
        "monkey123", "schach123", "rookhub1", "rookhub123",
    };

    protected override ValidationResult? IsValid(object? value, ValidationContext validationContext)
    {
        if (value is not string password || password.Length == 0)
            return ValidationResult.Success;                   // Leerfall meldet [Required]
        if (password.Length < MinimumLength)
            return new ValidationResult($"Password must be at least {MinimumLength} characters long.");
        if (Common.Contains(password) || password.Distinct().Count() == 1)
            return new ValidationResult("Password is too common, please choose a different one.");
        return ValidationResult.Success;
    }
}

public class RegisterDto
{
    [Required, MinLength(3), MaxLength(50)]
    public string Username { get; set; } = string.Empty;

    // Optional: leer/weggelassen = keine Email hinterlegt. Wenn angegeben, muss es
    // ein gueltiges Email-Format sein (EmailAddress laesst null durch, "" nicht ->
    // das Frontend sendet bei leerem Feld null).
    [EmailAddress, MaxLength(255)]
    public string? Email { get; set; }

    // Bewusst minimal: Mindestlänge + Sperrliste (siehe PasswordPolicyAttribute), keine Zeichenklassen.
    [Required, MinLength(PasswordPolicyAttribute.MinimumLength), MaxLength(1024), PasswordPolicy]
    public string Password { get; set; } = string.Empty;
}

public class LoginDto
{
    /// <summary>Benutzername ODER E-Mail-Adresse — höchstens <see cref="MaxNameLength"/> Zeichen (R1-001: ohne Deckel hielt die
    /// Konto-Bremse jeden beliebig langen Namen 15 Minuten im Speicher).</summary>
    [Required, MaxLength(MaxNameLength)]
    public string Username { get; set; } = string.Empty;

    [Required, MaxLength(1024)]
    public string Password { get; set; } = string.Empty;

    /// <summary>Längster sinnvoller Anmeldename: die E-Mail-Spalte (Benutzernamen haben höchstens 50).</summary>
    public const int MaxNameLength = 255;

    /// <summary>„Eingeloggt bleiben" — verlängert die Token-Gültigkeit (30 Tage statt 1 Tag).</summary>
    public bool RememberMe { get; set; }
}

public class AuthResponseDto
{
    public string Token { get; set; } = string.Empty;
    public string Username { get; set; } = string.Empty;
    public int UserId { get; set; }
    public bool IsAdmin { get; set; }
    /// <summary>True, wenn dieses Token von einem Admin per „Als Nutzer einsteigen" erzeugt wurde.</summary>
    public bool Impersonating { get; set; }
    /// <summary>Benutzername des Admins, der die Impersonation gestartet hat (nur bei Impersonating).</summary>
    public string? ImpersonatorUsername { get; set; }
    /// <summary>Anmeldezeitpunkt dieser Sitzung (<c>auth_time</c>, P-14) — nur serverintern, damit das geteilte Cookie
    /// denselben Zeitpunkt trägt wie das Token; geht nicht an den Client (steht ohnehin im Token).</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public DateTime? AuthTime { get; set; }
    /// <summary>Id des Admins bei <see cref="Impersonating"/> — nur serverintern (Anmelde-Übergabe während einer
    /// Impersonation prüft damit das geteilte Cookie des ADMINS, 1.074.0); geht nicht an den Client.</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public int? ImpersonatorId { get; set; }
}

public class ChangePasswordDto
{
    [Required]
    public string CurrentPassword { get; set; } = string.Empty;

    [Required, MinLength(PasswordPolicyAttribute.MinimumLength), MaxLength(1024), PasswordPolicy]
    public string NewPassword { get; set; } = string.Empty;
}

/// <summary>„Passwort vergessen" — Schritt 1: Reset-Link per E-Mail anfordern.</summary>
public class ForgotPasswordDto
{
    [Required, EmailAddress, MaxLength(255)]
    public string Email { get; set; } = string.Empty;

    /// <summary>Optional: die Seite, auf der „Passwort vergessen" geklickt wurde — <c>kidhub</c>, <c>turnier</c>
    /// oder <c>leaguehub</c>; alles andere (auch leer) = RookHub. Bestimmt Link-Ziel, Betreff und Absender der
    /// Mail (UX-031). Bewusst nur ein Schluessel und keine URL: ein freies Feld schleuste einen fremden Link in
    /// eine echte RookHub-Mail.</summary>
    [MaxLength(32)]
    public string? Site { get; set; }

    /// <summary>Optional: Sprache der Oberflaeche (z. B. <c>de</c>, <c>en</c>) — Sprache der Mail.</summary>
    [MaxLength(16)]
    public string? Lang { get; set; }
}

/// <summary>„Passwort vergessen" — Schritt 2: neues Passwort mit dem Token aus der E-Mail setzen.</summary>
public class ResetPasswordDto
{
    [Required]
    public string Token { get; set; } = string.Empty;

    [Required, MinLength(PasswordPolicyAttribute.MinimumLength), MaxLength(1024), PasswordPolicy]
    public string NewPassword { get; set; } = string.Empty;
}

/// <summary>Anforderung eines Anmelde-Uebergabe-Codes. Leer = Sprung innerhalb der gemeinsamen Elterndomaene.</summary>
public class HandoffRequestDto
{
    /// <summary>Nur ueber die Domaingrenze (rookhub.org ↔ *.oberschmid.homes): PKCE-Challenge S256 der Zielseite.</summary>
    [RegularExpression(@"\A[A-Za-z0-9_-]{43}\z")]
    public string? Challenge { get; set; }
}

/// <summary>Einloesung eines Anmelde-Uebergabe-Codes (siehe <c>AuthHandoffService</c>).</summary>
public class HandoffExchangeDto
{
    [Required, MaxLength(200)]
    public string Code { get; set; } = string.Empty;

    /// <summary>Pruefwert zu einem gebundenen Code (Sprung ueber die Domaingrenze); ersetzt das geteilte Cookie als Nachweis.</summary>
    [RegularExpression(@"\A[A-Za-z0-9_-]{43,128}\z")]
    public string? Verifier { get; set; }
}
