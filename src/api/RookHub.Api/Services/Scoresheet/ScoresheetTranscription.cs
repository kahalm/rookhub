using System.Text.Json;

namespace RookHub.Api.Services.Scoresheet;

/// <summary>Die Antwort des Modells, gelesen (Schema aus <see cref="ScoresheetPrompt.Schema"/>).</summary>
public sealed class ScoresheetTranscription
{
    public string? NotationLanguage { get; set; }
    public string? Event { get; set; }
    public string? Site { get; set; }
    public string? Date { get; set; }
    public string? DateIso { get; set; }
    public string? Round { get; set; }
    public string? White { get; set; }
    public string? Black { get; set; }
    public string? Result { get; set; }
    public List<Entry> Moves { get; set; } = new();
    public string? Remarks { get; set; }
    /// <summary>Maße des Bildes, das das Modell bekam (von uns an die gespeicherte Antwort gehängt, nicht vom Modell) —
    /// die Kästen stehen in dessen Pixeln. Fehlt bei Einlesungen vor 0.551.3.</summary>
    public int? ImageWidth { get; set; }
    public int? ImageHeight { get; set; }
    /// <summary>Maße JEDER Seite als [Breite, Höhe] — nur bei einem Formular über mehrere Fotos (0.600.0); die erste
    /// steht zusätzlich in <see cref="ImageWidth"/>/<see cref="ImageHeight"/>.</summary>
    public List<int[]>? PageSizes { get; set; }

    /// <summary>Über wie viele Fotos das Formular geht (1, solange <see cref="PageSizes"/> fehlt).</summary>
    public int PageCount => PageSizes is { Count: > 1 } p ? p.Count : 1;

    /// <summary>Die Antwort des Modells mit den Bildmaßen daneben (<see cref="ImageWidth"/>/<see cref="ImageHeight"/>);
    /// unverändert, wenn es keine Maße oder kein JSON-Objekt ist.</summary>
    public static string? WithImageSize(string? json, (int Width, int Height)? size)
        => WithImageSize(json, size is { } s ? new[] { s } : Array.Empty<(int, int)>());

    /// <summary>Dasselbe je Seite: die erste als <c>imageWidth</c>/<c>imageHeight</c>, bei mehreren Seiten alle als
    /// <c>pageSizes</c>.</summary>
    public static string? WithImageSize(string? json, IReadOnlyList<(int Width, int Height)> sizes)
    {
        if (json == null || sizes.Count == 0) return json;
        try
        {
            if (System.Text.Json.Nodes.JsonNode.Parse(json) is not System.Text.Json.Nodes.JsonObject o) return json;
            o["imageWidth"] = sizes[0].Width;
            o["imageHeight"] = sizes[0].Height;
            if (sizes.Count > 1)
                o["pageSizes"] = new System.Text.Json.Nodes.JsonArray(sizes
                    .Select(s => (System.Text.Json.Nodes.JsonNode?)new System.Text.Json.Nodes.JsonArray(s.Width, s.Height)).ToArray());
            return o.ToJsonString();
        }
        catch (JsonException) { return json; }
    }

    /// <summary>
    /// Die Kästen (Pixel des Bildes mit <paramref name="sizes"/> je Seite) so umrechnen, als wäre Seite i um
    /// <paramref name="turns"/>[i] Grad im Uhrzeigersinn gedreht (0/90/180/270) — für ein Foto, das nach einer Lesung von
    /// außen aufrecht gedreht wird (0.917.1, Formular 110). <c>null</c> bei kaputtem JSON oder falschem Winkel; Einträge
    /// ohne brauchbaren Kasten bleiben unverändert.
    /// </summary>
    public static string? RotateBoxes(string json, IReadOnlyList<int> turns, IReadOnlyList<(int Width, int Height)> sizes)
    {
        if (turns.Any(d => d is not (0 or 90 or 180 or 270)) || turns.Count != sizes.Count) return null;
        try
        {
            if (System.Text.Json.Nodes.JsonNode.Parse(json) is not System.Text.Json.Nodes.JsonObject o) return null;
            if (o["moves"] is not System.Text.Json.Nodes.JsonArray moves) return o.ToJsonString();
            foreach (var m in moves.OfType<System.Text.Json.Nodes.JsonObject>())
            {
                var page = turns.Count > 1 && m["page"] is System.Text.Json.Nodes.JsonValue pv && pv.TryGetValue<int>(out var pg)
                    ? Math.Clamp(pg, 1, turns.Count) : 1;
                var turn = turns[page - 1];
                if (turn == 0 || m["box"] is not System.Text.Json.Nodes.JsonArray { Count: 4 } box) continue;
                var v = new double[4];
                var ok = true;
                for (var i = 0; i < 4; i++)
                    if (box[i] is System.Text.Json.Nodes.JsonValue jv && jv.TryGetValue<double>(out var d)) v[i] = d; else ok = false;
                if (!ok) continue;
                var (w, h) = sizes[page - 1];
                (double X, double Y) P(double x, double y) => turn switch
                {
                    90 => (h - y, x),
                    180 => (w - x, h - y),
                    _ => (y, w - x),   // 270
                };
                var a = P(v[0], v[1]);
                var b = P(v[2], v[3]);
                m["box"] = new System.Text.Json.Nodes.JsonArray(
                    (int)Math.Round(Math.Min(a.X, b.X)), (int)Math.Round(Math.Min(a.Y, b.Y)),
                    (int)Math.Round(Math.Max(a.X, b.X)), (int)Math.Round(Math.Max(a.Y, b.Y)));
            }
            return o.ToJsonString();
        }
        catch (JsonException) { return null; }
    }

    /// <summary>Je Eintrag seine Seite (1-basiert), in 1..<see cref="PageCount"/> geklemmt — bei einer Seite immer 1.</summary>
    public List<int> EntryPages() => Moves.Select(m => PageOf(m)).ToList();

    private int PageOf(Entry m) => PageCount > 1 ? Math.Clamp(m.Page ?? 1, 1, PageCount) : 1;

    /// <summary>
    /// Je Eintrag der Kasten in 0..1000 des aufrechten Fotos (so rechnet die Korrekturseite), <c>null</c> = unbrauchbar.
    /// Mit Bildmaßen: Pixel → Promille. Ohne (Einlesungen von 0.550.0): die Kästen SOLLTEN schon 0..1000 sein; greift
    /// aber auch nur einer darüber hinaus, war es in Wahrheit Pixel eines unbekannten Bildes — dann alle verwerfen statt
    /// an den Rand gequetschte Ausschnitte zu zeigen (so auf Dev passiert: y bis 1790).
    /// </summary>
    public List<int[]?> NormalizedBoxes()
    {
        // Mehrere Seiten: jeder Kasten in den Pixeln SEINER Seite.
        if (PageCount > 1)
            return Moves.Select(m => PageSizes![PageOf(m) - 1] is { Length: 2 } s ? m.NormalizedBox(s[0], s[1]) : null).ToList();
        if (ImageWidth is int w && w > 0 && ImageHeight is int h && h > 0)
            return Moves.Select(m => m.NormalizedBox(w, h)).ToList();
        var outOfRange = Moves.Any(m => m.Box is { Count: 4 } b && b.Any(v => v > 1000));
        return Moves.Select(m => outOfRange ? null : m.NormalizedBox()).ToList();
    }

    /// <summary>
    /// Kästen auf den WEITEREN Fotos einer Seite (1.146.0): Foto-Nummer (ab 1) → je Eintrag der Kasten in 0..1000 DIESES
    /// Fotos, <c>null</c> = keiner. <c>null</c> insgesamt, wenn kein Eintrag einen hat. Die Korrekturseite überträgt
    /// fehlende Kästen aus den vorhandenen (Ankerpunkte), siehe <c>view-boxes.ts</c>.
    /// </summary>
    public Dictionary<int, List<int[]?>>? NormalizedViewBoxes()
    {
        var views = Moves.SelectMany(m => m.ViewBoxes?.Keys ?? Enumerable.Empty<string>())
            .Select(k => int.TryParse(k, out var v) ? v : 0).Where(v => v is >= 1 and <= 9).Distinct().OrderBy(v => v).ToList();
        var result = new Dictionary<int, List<int[]?>>();
        foreach (var v in views)
        {
            var list = Moves.Select(m => m.ViewBoxes != null && m.ViewBoxes.TryGetValue(v.ToString(System.Globalization.CultureInfo.InvariantCulture), out var b)
                && b is { Count: 4 } && b.All(x => x >= -30 && x <= 1030) ? Entry.PromilleOf(b.ToArray()) : null).ToList();
            if (list.Any(b => b != null)) result[v] = list;
        }
        return result.Count == 0 ? null : result;
    }

    public sealed class Entry
    {
        public int MoveNumber { get; set; }
        public string? Color { get; set; }
        public string Written { get; set; } = string.Empty;
        public string? San { get; set; }
        public List<string>? Alternatives { get; set; }
        public string? Confidence { get; set; }
        public string? Note { get; set; }
        /// <summary>Wo der Eintrag auf dem Foto steht: [x0, y0, x1, y1] in PIXELN des Bildes, das das Modell bekam
        /// (<see cref="ImageWidth"/> × <see cref="ImageHeight"/>, aufrecht wie im Browser); bei Einlesungen von 0.550.0
        /// als 0..1000 angefordert. Fehlt davor und bei dots.ocr.</summary>
        public List<int>? Box { get; set; }
        /// <summary>Auf welchem Foto der Eintrag steht (1 = erstes) — nur bei einem Formular über mehrere Fotos.</summary>
        public int? Page { get; set; }
        /// <summary>Wo der Eintrag auf einem WEITEREN Foto derselben Seite steht (1.146.0, z. B. das Exemplar des Gegners):
        /// Foto-Nummer als Text („1") → [x0, y0, x1, y1] in 0..1000 des aufrechten Fotos. Optional, auch nur für einige
        /// Einträge (Ankerpunkte) — die übrigen überträgt die Korrekturseite.</summary>
        public Dictionary<string, List<int>>? ViewBoxes { get; set; }
        /// <summary>Die neben dem Zug notierte Restzeit, WIE SIE DASTEHT („1:12", „72'"), leer = keine (1.015.0). Gelesen und
        /// geprüft wird sie von <see cref="ScoresheetClock"/>; fehlt bei Einlesungen davor.</summary>
        public string? Clock { get; set; }

        /// <summary>Pixel eines <paramref name="width"/>×<paramref name="height"/>-Bildes → 0..1000; ein Kasten, der
        /// deutlich (über 3 %) aus dem Bild ragt, stammt nicht aus diesem Bild → <c>null</c>.</summary>
        public int[]? NormalizedBox(int width, int height)
        {
            if (Box is not { Count: 4 } || width <= 0 || height <= 0) return null;
            if (Box.Any(v => v < -0.03 * Math.Max(width, height))
                || Box[0] > width * 1.03 || Box[2] > width * 1.03 || Box[1] > height * 1.03 || Box[3] > height * 1.03)
                return null;
            return Promille(new[]
            {
                (int)Math.Round(Box[0] * 1000.0 / width), (int)Math.Round(Box[1] * 1000.0 / height),
                (int)Math.Round(Box[2] * 1000.0 / width), (int)Math.Round(Box[3] * 1000.0 / height),
            });
        }

        /// <summary>Der Kasten, wenn er brauchbar ist: vier Werte, in 0..1000 geklemmt, Ecken sortiert, nicht leer —
        /// sonst <c>null</c>. Ein Modell kann Ecken vertauschen oder über den Rand greifen; ein kaputter Kasten soll
        /// die Korrekturseite nicht mit einem leeren Ausschnitt füllen.</summary>
        public int[]? NormalizedBox() => Box is { Count: 4 } ? Promille(Box.ToArray()) : null;

        internal static int[]? PromilleOf(int[] box) => Promille(box);

        private static int[]? Promille(int[] box)
        {
            var c = box.Select(v => Math.Clamp(v, 0, 1000)).ToArray();
            int x0 = Math.Min(c[0], c[2]), x1 = Math.Max(c[0], c[2]), y0 = Math.Min(c[1], c[3]), y1 = Math.Max(c[1], c[3]);
            return x1 - x0 < 2 || y1 - y0 < 2 ? null : new[] { x0, y0, x1, y1 };
        }

        /// <summary>Hat das Modell die notierte Restzeit mit in den Zug geschrieben („Sf3 81'"), obwohl <see cref="Clock"/>
        /// leer ist: abtrennen und als Uhr nehmen — sonst scheiterte der Zug am Auflöser.</summary>
        internal void SplitTrailingClock()
        {
            if (!string.IsNullOrWhiteSpace(Clock)) return;
            var m = TrailingClock.Match(Written ?? string.Empty);
            if (!m.Success || ScoresheetClock.Parse(m.Groups[2].Value) is null) return;
            Written = m.Groups[1].Value;
            Clock = m.Groups[2].Value;
            if (San is { } san && TrailingClock.Match(san) is { Success: true } s) San = s.Groups[1].Value;
        }

        private static readonly System.Text.RegularExpressions.Regex TrailingClock =
            new(@"^(\S.*?)\s+(\d{1,3}['’′]|\d{1,2}[:.]\d{2}(?:[:.]\d{2})?)$", System.Text.RegularExpressions.RegexOptions.Compiled);

        public ScannedPly ToScanned() => new(Written ?? string.Empty, string.IsNullOrWhiteSpace(San) ? null : San,
            Alternatives?.Where(a => !string.IsNullOrWhiteSpace(a)).Take(3).ToList(), Confidence);
    }

    public List<ScannedPly> Scanned() => Moves.Select(m => m.ToScanned()).ToList();

    /// <summary><c>null</c> bei kaputtem JSON.</summary>
    public static ScoresheetTranscription? Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            var t = JsonSerializer.Deserialize<ScoresheetTranscription>(json, ScoresheetScanService.Json);
            if (t == null) return null;
            t.Moves = t.Moves.Take(600).ToList();
            foreach (var m in t.Moves) m.SplitTrailingClock();
            return t;
        }
        catch (JsonException) { return null; }
    }
}
