namespace RookHub.Api.Services.Ebooks;

/// <summary>
/// Obergrenzen der Werkzeuge, die Buchseiten rendern (<c>pdftoppm</c>, <c>ddjvu</c>). Sie laufen im Container der API; die
/// eigentliche Prüfung steht davor (<see cref="EbookPdfRender"/>, <see cref="EbookDjvuPages"/>), diese Werte setzt zusätzlich
/// das Betriebssystem durch (<see cref="ExternalProcessLimits"/>), falls eine Datei etwas anderes enthält, als sie angibt.
/// </summary>
public static class EbookToolLimits
{
    /// <summary>Adressraum je Werkzeug. Gemessen: eine Farbseite mit 86 Megapixeln (so groß wie die größten der Bibliothek) braucht
    /// in <c>ddjvu</c> rund 600 MB.</summary>
    public const long MemoryBytes = 3L * 1024 * 1024 * 1024;

    /// <summary>Größte Lesefassung (und größte Zwischendatei dafür). Die größten echten liegen bei 2,4 GB (Scans mit
    /// falscher Auflösungsangabe).</summary>
    public const long MaxReadingPdfBytes = 4L * 1024 * 1024 * 1024;

    /// <summary>Grenzen für einen Lauf, der Dateien bis <paramref name="fileBytes"/> schreiben darf.</summary>
    public static ExternalProcessLimits For(long fileBytes) => new(MemoryBytes, fileBytes);
}
