using System.Buffers.Binary;

namespace RookHub.Api.Services.Ebooks;

/// <summary>Größe einer DjVu-Seite: Pixel des Scans und seine Auflösung.</summary>
public readonly record struct DjvuPageSize(int Width, int Height, int Dpi)
{
    /// <summary>Pixel der Seite, wie der Scan sie hat.</summary>
    public long Pixels => (long)Width * Height;

    /// <summary>Pixel der Seite in <paramref name="dpi"/> (<c>ddjvu -scale</c>).</summary>
    public long PixelsAt(int dpi) => (long)((double)Width * dpi / Dpi * ((double)Height * dpi / Dpi));
}

/// <summary>
/// Seitenzahl und Seitengrößen einer DjVu, BEVOR <c>ddjvu</c> sie rendert (Lesefassung, Titelbild). Gelesen werden nur die
/// Köpfe der Datei, kein Bild und kein Werkzeug: das Verzeichnis (<c>DIRM</c>) nennt die Stelle jeder Komponente — dieselbe
/// Angabe, nach der <c>ddjvu</c> vorgeht —, der <c>INFO</c>-Block einer Seite Breite, Höhe und Auflösung.
/// </summary>
public static class EbookDjvuPages
{
    /// <summary>Höchstens so viele Seiten; das dickste Buch der Bibliothek hat 3 232.</summary>
    public const int MaxPages = 20_000;

    /// <summary>Höchstens so viele Pixel hat eine Seite, als Scan wie gerendert (ein Farbbild: 600 MB). Die größten echten Seiten
    /// liegen bei 86 Megapixeln — A4 in 600 dpi hat 35, und Scans mit zu klein angegebener Auflösung wachsen beim Rendern.</summary>
    public const long MaxPagePixels = 200_000_000;

    /// <summary>Höchstens so viele Pixel hat das ganze Buch, gerendert. Das größte echte liegt bei 29 Milliarden (3 232 Seiten mit
    /// falscher Auflösung), ein gewöhnliches bei 0,3.</summary>
    public const long MaxBookPixels = 80_000_000_000;

    /// <summary>Alle Seiten; <c>null</c>, wenn sie in eigenen Dateien stehen („indirekte“ DjVu). Keine lesbare DjVu:
    /// <see cref="InvalidDataException"/>.</summary>
    public static List<DjvuPageSize>? Read(string path)
    {
        using var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 1);
        return Read(f);
    }

    internal static List<DjvuPageSize>? Read(Stream f)
    {
        Span<byte> head = stackalloc byte[16];
        if (!TryRead(f, 0, head) || !head[..8].SequenceEqual("AT&TFORM"u8)) throw new InvalidDataException("not a DjVu file");
        if (head[12..].SequenceEqual("DJVU"u8)) return [PageAt(f, 4) ?? throw new InvalidDataException("DjVu page without size")];
        Span<byte> dir = stackalloc byte[11];
        if (!head[12..].SequenceEqual("DJVM"u8) || !TryRead(f, 16, dir) || !dir[..4].SequenceEqual("DIRM"u8))
            throw new InvalidDataException("DjVu without directory");
        if ((dir[8] & 0x80) == 0) return null;
        var count = BinaryPrimitives.ReadUInt16BigEndian(dir[9..]);
        var offsets = new byte[count * 4];
        if (!TryRead(f, 27, offsets)) throw new InvalidDataException("DjVu directory cut off");
        var pages = new List<DjvuPageSize>(count);
        for (var i = 0; i < count; i++)
            if (PageAt(f, BinaryPrimitives.ReadUInt32BigEndian(offsets.AsSpan(i * 4))) is { } page) pages.Add(page);
        return pages.Count > 0 ? pages : throw new InvalidDataException("DjVu without pages");
    }

    /// <summary>Seite, deren FORM bei <paramref name="offset"/> beginnt; <c>null</c> = keine Seite (gemeinsame Daten, Vorschaubilder).</summary>
    private static DjvuPageSize? PageAt(Stream f, long offset)
    {
        Span<byte> b = stackalloc byte[28];
        // FORM (4) Länge (4) DJVU (4), dann als erster Block INFO (4) Länge (4): Breite, Höhe (je 2, höchstes Byte zuerst),
        // Fassung (2), Auflösung (2, niedrigstes Byte zuerst).
        if (!TryRead(f, offset, b[..12]) || !b[..4].SequenceEqual("FORM"u8)) throw new InvalidDataException("DjVu component missing");
        if (!b[8..12].SequenceEqual("DJVU"u8)) return null;
        if (!TryRead(f, offset, b) || !b[12..16].SequenceEqual("INFO"u8)) throw new InvalidDataException("DjVu page without size");
        var dpi = BinaryPrimitives.ReadUInt16LittleEndian(b[26..]);
        return new DjvuPageSize(BinaryPrimitives.ReadUInt16BigEndian(b[20..]), BinaryPrimitives.ReadUInt16BigEndian(b[22..]),
            dpi is >= 25 and <= 6000 ? dpi : 300);   // wie djvulibre: außerhalb gilt 300
    }

    private static bool TryRead(Stream f, long offset, Span<byte> into)
    {
        if (offset + into.Length > f.Length) return false;
        f.Position = offset;
        f.ReadExactly(into);
        return true;
    }

    /// <summary>Warum das Buch nicht gerendert wird, oder <c>null</c>. <paramref name="dpi"/> = Zielauflösung, <c>null</c> = so fein wie
    /// der Scan; <paramref name="firstPages"/> = nur so viele Seiten vom Anfang werden gerendert.</summary>
    public static string? Reject(IReadOnlyList<DjvuPageSize> pages, int? dpi, int? firstPages = null)
    {
        if (pages.Count > MaxPages) return $"{pages.Count} pages (limit {MaxPages})";
        long total = 0;
        for (var i = 0; i < pages.Count && i < (firstPages ?? int.MaxValue); i++)
        {
            var rendered = dpi is { } d ? pages[i].PixelsAt(d) : pages[i].Pixels;
            if (Math.Max(rendered, pages[i].Pixels) > MaxPagePixels)
                return $"page {i + 1} is too large ({pages[i].Width} x {pages[i].Height} at {pages[i].Dpi} dpi)";
            total += rendered;
        }
        return total > MaxBookPixels ? $"{total / 1_000_000_000} billion pixels (limit {MaxBookPixels / 1_000_000_000})" : null;
    }

    /// <summary><see cref="Read(string)"/> und <see cref="Reject"/> in einem: warum die Datei nicht gerendert wird, oder <c>null</c>.
    /// Eine indirekte DjVu geht durch (nur Bibliothek; dort gelten die Grenzen des Werkzeugs, <see cref="EbookToolLimits"/>).</summary>
    public static string? Reject(string path, int? dpi, int? firstPages = null)
    {
        try { return Read(path) is { } pages ? Reject(pages, dpi, firstPages) : null; }
        catch (InvalidDataException ex) { return ex.Message; }
    }
}
