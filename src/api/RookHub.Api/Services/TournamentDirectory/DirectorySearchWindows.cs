using System.Text.Json;

namespace RookHub.Api.Services.TournamentDirectory;

/// <summary>
/// Eine Trefferliste der chess-results-Turniersuche vollstaendig holen: chess-results (und der Crawler) kappen bei einer
/// festen Zeilenzahl. Erreicht ein Abruf diese Grenze, wird sein Datumsfenster halbiert und jede Haelfte einzeln geholt —
/// bis hinunter zu einem Tag. Vorher blieben Indien und Russland bei genau 2000 Zeilen stehen: Art und System
/// unbekannt, keine Verschwunden-Erkennung (TODO K2, 2026-12-24).
///
/// <para>Die Suche filtert auf das END-Datum, ein Turnier gehoert also zu genau einem Tag; Langzeitturniere gehen an der
/// Teilung nicht verloren. Die Haelften ueberlappen trotzdem um einen Tag, damit es nicht darauf ankommt, ob
/// chess-results die Grenztage einschliesst; doppelte Treffer fallen ueber die Turniernummer heraus.</para>
/// </summary>
internal static class DirectorySearchWindows
{
    /// <summary>So viele Abrufe darf EINE Trefferliste hoechstens kosten. Der Crawler ist gedrosselt, und ohne Deckel liefe
    /// eine Quelle, die unabhaengig vom Fenster immer die volle Zeilenzahl liefert, in ueber tausend Abrufe.</summary>
    internal const int MaxFetches = 32;

    /// <param name="Truncated">Mindestens ein Fenster blieb abgeschnitten (ein einzelner Tag ueber der Grenze oder
    /// <see cref="MaxFetches"/> erreicht) — die Liste ist dann NICHT vollstaendig.</param>
    /// <param name="Fetches">Zahl der Abrufe; 1 = ohne Teilung.</param>
    internal sealed record Result(List<DirectorySearchRows.CrawlerDirectoryRow> Rows, bool Truncated, int Fetches);

    /// <param name="fetch">Holt die Trefferliste eines Fensters. Ein Fehler geht an den Aufrufer durch: eine Liste, der ein
    /// Fenster fehlt, darf nie als vollstaendig gelten.</param>
    internal static async Task<Result> FetchAsync(Func<DateOnly, DateOnly, Task<JsonElement>> fetch,
        DateOnly from, DateOnly to, int maxRows)
    {
        var rows = new List<DirectorySearchRows.CrawlerDirectoryRow>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var truncated = false;
        var fetches = 0;
        var open = new Queue<(DateOnly From, DateOnly To)>();
        open.Enqueue((from, to));

        while (open.TryDequeue(out var window))
        {
            var json = await fetch(window.From, window.To);
            fetches++;
            foreach (var row in DirectorySearchRows.ParseRows(json))
                if (seen.Add(row.ChessResultsId)) rows.Add(row);

            // Gezaehlt wird, was GELIEFERT wurde, nicht was lesbar war: eine Zeile ohne Namen machte sonst aus einer
            // abgeschnittenen Liste eine vollstaendige.
            if (json.ValueKind != JsonValueKind.Array || json.GetArrayLength() < maxRows) continue;

            var days = window.To.DayNumber - window.From.DayNumber;
            // Beide Haelften muessen noch in den Deckel passen, samt allem, was schon ansteht.
            if (days < 1 || fetches + open.Count + 2 > MaxFetches)
            {
                truncated = true;
                continue;
            }
            var middle = window.From.AddDays(days / 2);
            open.Enqueue((window.From, middle));
            // Zwei Tage lassen sich nur ohne Ueberlappung teilen.
            open.Enqueue((days == 1 ? window.To : middle, window.To));
        }
        return new Result(rows, truncated, fetches);
    }
}
