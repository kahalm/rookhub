using System.Text;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Engines.AnalysisRooms;

/// <summary>
/// Obergrenzen der Analyseräume in Bytes und Stück (Entscheidung des Betreibers, 24.12.2026). Gezählt wird, was MariaDB für
/// Zugbaum und Anmerkungen ablegt (UTF-8, nach der Serialisierung) — mitgeführt in <see cref="AnalysisRoom.SizeBytes"/>.
/// <para>Größenordnung: ein voller Baum (<see cref="RoomTree.MaxNodes"/> Züge) sind rund 90 KB, ein Kommentar von 150 Zeichen
/// 40 Züge tief samt Weg und Autor rund 600 Bytes. Ein Gast-Raum fasst damit den vollen Baum und gut 500 solche Kommentare, ein
/// Raum mit Konto das Vierfache (Trainerstunden: ein Raum lebt über Monate weiter, mit vielen Beteiligten).</para>
/// </summary>
public static class AnalysisRoomLimits
{
    /// <summary>Raum ohne Besitzer-Konto.</summary>
    public const int GuestRoomBytes = 512 * 1024;
    /// <summary>Raum mit Besitzer-Konto (auch Gastprofile).</summary>
    public const int AccountRoomBytes = 2 * 1024 * 1024;

    /// <summary>Anteil je Raum, der den Teilnehmern vorbehalten ist (Farbe und Hash je Kennung, höchstens
    /// <see cref="RoomNotes.MaxColors"/> Kennungen zu je rund 140 Bytes): auch in einem Raum, den Züge und Kommentare
    /// ausfüllen, kann noch jemand beitreten.</summary>
    public const int ParticipantReserveBytes = 72 * 1024;

    /// <summary>Räume je Konto. „Meine Analyseräume“ listet 200; 300 lassen Luft (ein Raum je Trainingstag über mehrere Jahre
    /// Vereinsbetrieb).</summary>
    public const int MaxRoomsPerAccount = 300;
    /// <summary>Alle Räume eines Kontos zusammen: im Schnitt gut 300 KB je Raum bei voller Zahl.</summary>
    public const long MaxBytesPerAccount = 100L * 1024 * 1024;

    /// <summary>Neue Räume ohne Konto je Anschluss und 24 h — ein Vereins-WLAN oder ein Mobilfunknetz hinter einer Adresse
    /// kommt damit aus.</summary>
    public const int GuestRoomsPerAddressAndDay = 100;
    /// <summary>Um so viele Bytes dürfen Gast-Räume je Anschluss und 24 h zusammen wachsen: neue Räume, Züge, Kommentare, Formen
    /// und Beitritte, auch in älteren Räumen. So viel wie 100 volle Räume; ein Kommentar sind höchstens wenige KB, ein
    /// Vereinsabend also ein Bruchteil. Weniger als das Zehntel des Gesamtdeckels, das der Aufräumlauf täglich mindestens frei hält — ein
    /// Anschluss allein füllt ihn zwischen zwei Läufen nicht.</summary>
    public const long GuestBytesPerAddressAndDay = GuestRoomsPerAddressAndDay * (long)GuestRoomBytes;
    /// <summary>Ab hier gilt ein Raum als groß (ein gewöhnlicher hat wenige KB): wird der Platz für Gast-Räume knapp, gehen
    /// zuerst die großen.</summary>
    public const int LargeRoomBytes = 64 * 1024;
    /// <summary>Neue Räume je Konto und 24 h (Anlegen prüft jeden Zug).</summary>
    public const int RoomsPerAccountAndDay = 300;

    /// <summary>Beim Wachsen wird der Gesamtstand nur geprüft, wenn der Raum eine Stufe dieser Größe überschreitet.</summary>
    public const int GrowthStepBytes = 32 * 1024;

    /// <summary>Rumpf beim Anlegen — wie die Vorgabe von nginx (1 MB); ein voller Baum mit Kommentaren passt hinein.</summary>
    public const int MaxCreateBodyBytes = 1024 * 1024;
    /// <summary>Rumpf einer Operation: ein Weg von 600 Halbzügen (~5 KB) plus Kommentar bzw. fünf Engine-Linien.</summary>
    public const int MaxOpBodyBytes = 64 * 1024;

    public static int RoomBytes(int? ownerUserId) => ownerUserId is null ? GuestRoomBytes : AccountRoomBytes;

    /// <summary>Bytes von Zugbaum und Anmerkungen zusammen.</summary>
    public static int SizeOf(string? treeJson, string? notesJson) =>
        Encoding.UTF8.GetByteCount(treeJson ?? "") + Encoding.UTF8.GetByteCount(notesJson ?? "");
}
