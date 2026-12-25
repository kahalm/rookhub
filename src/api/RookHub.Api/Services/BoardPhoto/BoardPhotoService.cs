using RookHub.Api.DTOs.BoardPhoto;
using RookHub.Api.Services.Scoresheet;

namespace RookHub.Api.Services.BoardPhoto;

/// <summary>
/// „Stellung aus Bild“ (Analysebrett): ein Brettausschnitt + die vier Ecken der Spielfläche → eine Stellung zum Prüfen.
/// Das Bild wird nirgends gespeichert; es lebt nur im Speicher dieser Anfrage.
/// </summary>
public sealed class BoardPhotoService(IBoardPhotoVisionClient vision, BoardPhotoBudget budget, BoardPhotoOptions options,
    ILogger<BoardPhotoService> logger)
{
    /// <summary>Größter Ausschnitt; der Browser schickt ein JPEG mit höchstens <see cref="FullEdge"/> px, rund 1 MB.</summary>
    public const long MaxUploadBytes = 8 * 1024 * 1024;
    /// <summary>Längste Seite der ersten bzw. zweiten Lesung. Verschiedene Größen, damit sich ein Lesefehler nicht einfach
    /// wiederholt.</summary>
    public const int FullEdge = 2200;
    public const int SecondEdge = 1500;
    private const int MinEdge = 200;
    internal static readonly TimeSpan ReadTimeout = TimeSpan.FromSeconds(50);

    public bool Available => options.Enabled && vision.IsConfigured;

    public async Task<BoardPhotoStatusDto> StatusAsync(int userId, CancellationToken ct = default)
    {
        if (!Available) return new BoardPhotoStatusDto { Available = false, DailyLimit = options.DailyPerUser };
        var (blocked, used, admin) = await budget.StateAsync(userId, ct);
        return new BoardPhotoStatusDto
        {
            Available = true, Blocked = blocked, DailyLimit = options.DailyPerUser, UsedToday = used, Unlimited = admin,
        };
    }

    /// <summary>So viele Bilder werden im ganzen Prozess zugleich dekodiert.</summary>
    private static readonly SemaphoreSlim Decoding = new(2, 2);

    /// <summary>Liest den Ausschnitt. <paramref name="corners"/>: a1, a8, h8, h1 in Pixeln des Ausschnitts (dürfen außerhalb
    /// liegen, wenn das Brett abgeschnitten ist). Absage-Gründe: <c>notAvailable</c>, <c>unsupportedImage</c>,
    /// <c>invalidCorners</c>, <c>monthlyBudget</c>, <c>dailyLimit</c>, <c>refused</c>, <c>failed</c>.</summary>
    public async Task<(BoardPhotoResultDto? Result, string? Reason)> ReadAsync(int userId, byte[] image,
        IReadOnlyList<PhotoPoint> corners, CancellationToken ct = default)
    {
        if (!Available) return (null, "notAvailable");
        // Erst das Kontingent (gebucht wird es unten), dann das Dekodieren — das kostet viel Speicher, darum nur wenige zugleich.
        if ((await budget.StateAsync(userId, ct)).Blocked is { } spent) return (null, spent);
        if (ScoresheetImage.Size(image) is not { } size || Math.Max(size.Width, size.Height) < MinEdge) return (null, "unsupportedImage");
        byte[]? full, small;
        await Decoding.WaitAsync(ct);
        try
        {
            // Auch die erste Fassung läuft durch Prepare: das wirft EXIF/GPS weg und liefert sicher ein JPEG.
            full = ScoresheetImage.Prepare(image, FullEdge);
            small = full is null ? null : ScoresheetImage.Prepare(image, SecondEdge);
        }
        finally { Decoding.Release(); }
        if (full is null || small is null || ScoresheetImage.Size(full) is not { } fullSize || ScoresheetImage.Size(small) is not { } smallSize)
            return (null, "unsupportedImage");
        var limit = 4d * Math.Max(size.Width, size.Height);
        if (corners.Any(p => Math.Abs(p.X) > limit || Math.Abs(p.Y) > limit) || BoardHomography.FromCorners(corners) is not { } board)
            return (null, "invalidCorners");

        var (readId, blocked) = await budget.ReserveAsync(userId, ct);
        if (blocked != null) return (null, blocked);

        // Ab hier ohne das Token der Anfrage: bricht der Browser ab, ist das Geld trotzdem ausgegeben und wird verbucht.
        using var timeout = new CancellationTokenSource(ReadTimeout);
        var answers = await Task.WhenAll(TryReadAsync(full, fullSize, timeout.Token), TryReadAsync(small, smallSize, timeout.Token));
        var boards = new[]
        {
            SeenBoard.Parse(answers[0].Text, (double)size.Width / fullSize.Width),
            SeenBoard.Parse(answers[1].Text, (double)size.Width / smallSize.Width),
        }.OfType<SeenBoard>().ToArray();

        var error = boards.Length > 0 ? null
            : answers.Any(a => a.Error == "refused") ? "refused" : "failed";
        await budget.SettleAsync(readId, answers.Sum(Cost), answers.Sum(a => a.InputTokens), answers.Sum(a => a.OutputTokens), error);
        if (error != null) return (null, error);

        var result = BoardPhotoReading.Combine(boards[0], boards.ElementAtOrDefault(1), board, size.Width, size.Height);
        logger.LogInformation("Stellung aus Bild gelesen: {Uncertain} Felder zu prüfen, {Warnings} Auffälligkeiten.",
            result.Uncertain.Count, result.Warnings.Count);
        return (result, null);
    }

    /// <summary>Zeitüberschreitung: der Verbrauch ist unbekannt — die Reserve bleibt stehen (<see cref="Cost"/>).</summary>
    private async Task<AnthropicStreamResult> TryReadAsync(byte[] jpeg, (int Width, int Height) size, CancellationToken ct)
    {
        try { return await vision.ReadAsync(jpeg, size.Width, size.Height, ct); }
        catch (OperationCanceledException)
        {
            logger.LogWarning("Stellung aus Bild: Zeitüberschreitung nach {Seconds} s.", ReadTimeout.TotalSeconds);
            return new(null, "timeout", 0, 0);
        }
    }

    private long Cost(AnthropicStreamResult r) =>
        r.Error == "timeout" ? options.ReserveMicroUsdPerRead : options.CostMicroUsd(r.InputTokens, r.OutputTokens);
}
