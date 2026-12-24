using System.IO.Compression;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Ebooks;

/// <summary>Welche Bilder stehen in welchem Spine-Kapitel des ECHTEN EPUB eines Buchs — zum Prüfen von Bildzuordnungen, die
/// von außen kommen. Dieselbe Lesart wie die Erkennung (<see cref="EbookEpubContent.Read"/>).</summary>
public static class EbookEpubImages
{
    /// <summary>Die Paare (Bildpfad, Kapitel) oder ein Fehlertext, wenn es kein lesbares echtes EPUB gibt.</summary>
    public static async Task<(HashSet<(string Image, int Chapter)>? Images, string? Error)> ReadAsync(EbookStorage storage, Ebook ebook, CancellationToken ct)
    {
        var file = RealEpub(ebook);
        if (file == null) return (null, NoEpub);
        var path = storage.ResolveFile(ebook, file);
        if (!File.Exists(path)) return (null, "The EPUB file is missing on the server.");
        try
        {
            return (await Task.Run(() =>
            {
                using var zip = ZipFile.OpenRead(path);
                return EbookEpubContent.Stream(zip).Where(b => b.Image != null).Select(b => (b.Image!, b.Spine)).ToHashSet();
            }, ct), null);
        }
        catch (Exception ex) when (ex is InvalidDataException or IOException) { return (null, "The EPUB cannot be read."); }
    }

    public const string NoEpub = "The book has no original EPUB.";

    /// <summary>Das vom Verlag stammende EPUB, nie der Fließtext aus dem PDF.</summary>
    public static EbookFile? RealEpub(Ebook ebook) => ebook.Files.FirstOrDefault(f => f.Format == "epub" && !f.Derived);

    /// <summary>Fehlertext oder <c>null</c>: Pfad und Kapitel angegeben, nicht zu lang, Bild kommt im Kapitel vor.</summary>
    public static string? Check(HashSet<(string Image, int Chapter)> images, string imageRef, int? chapter)
    {
        if (imageRef.Length is 0 or > 300) return "The image path must have 1 to 300 characters.";
        if (chapter is not int c) return "The EPUB chapter is missing.";
        return images.Contains((imageRef, c)) ? null : $"The image is not in EPUB chapter {c}.";
    }
}
