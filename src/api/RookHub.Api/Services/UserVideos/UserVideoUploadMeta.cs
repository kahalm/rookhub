using System.Text.Json;
using RookHub.Api.DTOs.UserVideos;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Zustand eines offenen Uploads, als <c>meta.json</c> im Upload-Ordner (keine Tabelle: ein Upload lebt Minuten bis Tage
/// und braucht außer seinen Dateien nur diese paar Felder). Ein Neustart verliert dadurch nichts; ein Upload, der beim
/// Neustart in <c>processing</c> stand, wird beim nächsten Statusabruf neu eingereiht.
/// </summary>
public sealed class UserVideoUploadMeta
{
    public const string Uploading = "uploading";
    public const string Processing = "processing";
    public const string Done = "done";
    public const string Failed = "failed";

    public string UploadId { get; set; } = string.Empty;
    public int UserId { get; set; }
    public string State { get; set; } = Uploading;
    public string? Error { get; set; }
    public int? VideoId { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public List<string> Tracks { get; set; } = [];
    public List<string> Subtitles { get; set; } = [];
    public UserVideoUploadCreateDto Request { get; set; } = new();

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static UserVideoUploadMeta? Load(string dir)
    {
        var path = Path.Combine(dir, "meta.json");
        if (!File.Exists(path)) return null;
        try
        {
            return JsonSerializer.Deserialize<UserVideoUploadMeta>(File.ReadAllText(path), Json);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public void Save(string dir)
    {
        Directory.CreateDirectory(dir);
        var path = Path.Combine(dir, "meta.json");
        var tmp = path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(this, Json));
        File.Move(tmp, path, overwrite: true);
    }

    public static string TrackFile(string dir, string track) => Path.Combine(dir, track + ".part");
    public static string SubtitleFile(string dir, string lang) => Path.Combine(dir, "subs." + lang + ".vtt");
}
