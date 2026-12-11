using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.DTOs;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using RookHub.Api.DTOs.Courses;

namespace RookHub.Api.Controllers.Courses;

/// <summary>
/// Aufgabenblätter: die Zwischenablage (Sammelkorb für alles, was man „an ein Aufgabenblatt
/// schickt") und die benannten Blätter, die man später wieder bearbeitet und druckt.
/// </summary>
[ApiController]
[Route("api/worksheets")]
[Authorize]
public class WorksheetController : BaseApiController
{
    private readonly WorksheetService _worksheets;

    public WorksheetController(WorksheetService worksheets) => _worksheets = worksheets;

    // Jede Fehlerantwort trägt { message } wie in den übrigen Kurs-Controllern (Codereview A7-011; vorher leerer 404).
    private NotFoundObjectResult SheetNotFound() => NotFound(new { message = "Worksheet not found." });
    private NotFoundObjectResult ItemNotFound() => NotFound(new { message = "Item not found." });

    /// <summary>Übersicht: Zwischenablage zuerst, dann die benannten Blätter (zuletzt geändert zuerst).</summary>
    [HttpGet]
    public async Task<ActionResult<List<WorksheetSummaryDto>>> List()
        => Ok(await _worksheets.ListAsync(GetUserId()));

    /// <summary>Die Zwischenablage samt Stellungen (wird beim ersten Zugriff angelegt).</summary>
    [HttpGet("clipboard")]
    public async Task<ActionResult<WorksheetDto>> Clipboard()
        => Ok(await _worksheets.GetClipboardAsync(GetUserId()));

    /// <summary>Ein Blatt samt Stellungen.</summary>
    [HttpGet("{id:int}")]
    public async Task<ActionResult<WorksheetDto>> Get(int id)
    {
        var sheet = await _worksheets.GetAsync(GetUserId(), id);
        return sheet == null ? SheetNotFound() : Ok(sheet);
    }

    /// <summary>Leeres benanntes Blatt anlegen.</summary>
    [HttpPost]
    public async Task<ActionResult<WorksheetDto>> Create([FromBody] CreateWorksheetDto dto)
        => Ok(await _worksheets.CreateAsync(GetUserId(), dto.Name, dto.PerPage, dto.Description));

    /// <summary>Die Zwischenablage unter einem Namen sichern — die Stellungen wandern mit, die Ablage
    /// ist danach leer. 400, wenn nichts in der Ablage liegt.</summary>
    [HttpPost("clipboard/save")]
    public async Task<ActionResult<WorksheetDto>> SaveClipboard([FromBody] CreateWorksheetDto dto)
    {
        var sheet = await _worksheets.SaveClipboardAsAsync(GetUserId(), dto.Name, dto.PerPage);
        return sheet == null ? BadRequest(new { message = "Clipboard is empty." }) : Ok(sheet);
    }

    /// <summary>Umbenennen / Dichte (Diagramme je Seite) ändern.</summary>
    [HttpPut("{id:int}")]
    public async Task<ActionResult<WorksheetDto>> Update(int id, [FromBody] UpdateWorksheetDto dto)
    {
        var sheet = await _worksheets.UpdateAsync(GetUserId(), id, dto);
        return sheet == null ? SheetNotFound() : Ok(sheet);
    }

    /// <summary>Blatt löschen; die Zwischenablage wird dabei nur geleert.</summary>
    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id)
        => await _worksheets.DeleteAsync(GetUserId(), id) ? NoContent() : SheetNotFound();

    /// <summary>Alle Stellungen eines Blatts entfernen.</summary>
    [HttpDelete("{id:int}/items")]
    public async Task<ActionResult<WorksheetDto>> Clear(int id, [FromQuery] int? baseVersion = null)
    {
        var sheet = await _worksheets.ClearAsync(GetUserId(), id, baseVersion);
        return sheet == null ? SheetNotFound() : Ok(sheet);
    }

    /// <summary>„An Aufgabenblatt senden": Stellungen anhängen (<c>worksheetId</c> leer = Zwischenablage).</summary>
    [HttpPost("items")]
    public async Task<ActionResult<AddWorksheetItemsResultDto>> AddItems([FromBody] AddWorksheetItemsDto dto)
    {
        var result = await _worksheets.AddItemsAsync(GetUserId(), dto.WorksheetId, dto.Items ?? new());
        return result == null ? SheetNotFound() : Ok(result);
    }

    /// <summary>Überschrift/Begleittext/Ausrichtung einer Aufgabe ändern.</summary>
    [HttpPut("{id:int}/items/{itemId:int}")]
    public async Task<ActionResult<WorksheetItemUpdateResultDto>> UpdateItem(int id, int itemId, [FromBody] UpdateWorksheetItemDto dto)
    {
        var item = await _worksheets.UpdateItemAsync(GetUserId(), id, itemId, dto);
        return item == null ? ItemNotFound() : Ok(item);
    }

    /// <summary>Eine Aufgabe vom Blatt nehmen.</summary>
    [HttpDelete("{id:int}/items/{itemId:int}")]
    public async Task<IActionResult> DeleteItem(int id, int itemId)
        => await _worksheets.DeleteItemAsync(GetUserId(), id, itemId) ? NoContent() : ItemNotFound();

    /// <summary>Öffentlichen Link einschalten (idempotent) → `{ shareToken }`. Die Zwischenablage
    /// lässt sich nicht teilen (404) — sie ist Arbeitsfläche, ihr Inhalt wechselt ständig.</summary>
    [HttpPost("{id:int}/share")]
    public async Task<ActionResult<WorksheetShareDto>> Share(int id)
    {
        var token = await _worksheets.ShareAsync(GetUserId(), id);
        return token == null ? SheetNotFound() : Ok(new WorksheetShareDto { ShareToken = token });
    }

    /// <summary>Öffentlichen Link abschalten (ein späteres Teilen erzeugt ein neues Token).</summary>
    [HttpDelete("{id:int}/share")]
    public async Task<IActionResult> Unshare(int id)
        => await _worksheets.UnshareAsync(GetUserId(), id) ? NoContent() : SheetNotFound();

    /// <summary>Das geteilte Blatt hinter dem Link — OHNE Anmeldung (QR-Code auf dem Ausdruck).</summary>
    [HttpGet("shared/{token}")]
    [AllowAnonymous]
    public async Task<ActionResult<SharedWorksheetDto>> Shared(string token)
    {
        var sheet = await _worksheets.GetSharedAsync(token);
        return sheet == null ? NotFound(new { message = "Shared worksheet not found." }) : Ok(sheet);
    }

    /// <summary>Reihenfolge setzen (Item-IDs in Wunsch-Abfolge).</summary>
    [HttpPut("{id:int}/order")]
    public async Task<ActionResult<WorksheetDto>> Reorder(int id, [FromBody] ReorderWorksheetDto dto)
    {
        var sheet = await _worksheets.ReorderAsync(GetUserId(), id, dto.ItemIds ?? new(), dto.BaseVersion);
        return sheet == null ? SheetNotFound() : Ok(sheet);
    }

    // ===== Mitbearbeiter (1.144.0) =====

    /// <summary>Wer das Blatt mitbearbeitet (sichtbar für Besitzer und Mitbearbeiter).</summary>
    [HttpGet("{id:int}/collaborators")]
    public async Task<ActionResult<List<WorksheetCollaboratorDto>>> Collaborators(int id)
    {
        var list = await _worksheets.GetCollaboratorsAsync(GetUserId(), id);
        return list == null ? SheetNotFound() : Ok(list);
    }

    /// <summary>Mitbearbeiter hinzufügen (nur Besitzer; beliebige Nutzer) — jeder neue bekommt eine Glocke.</summary>
    [HttpPost("{id:int}/collaborators")]
    public async Task<ActionResult<AddWorksheetCollaboratorsResultDto>> AddCollaborators(int id, [FromBody] AddWorksheetCollaboratorsDto dto)
    {
        var result = await _worksheets.AddCollaboratorsAsync(GetUserId(), id, dto.UserIds ?? new());
        return result == null ? SheetNotFound() : Ok(result);
    }

    /// <summary>Blatt verlassen: der angemeldete Mitbearbeiter nimmt sich selbst heraus.</summary>
    [HttpDelete("{id:int}/collaborators/me")]
    public async Task<IActionResult> Leave(int id)
        => await _worksheets.RemoveCollaboratorAsync(GetUserId(), id, GetUserId()) ? NoContent() : SheetNotFound();

    /// <summary>Mitbearbeiter entfernen (Besitzer: jeden; Mitbearbeiter: nur sich selbst = Blatt verlassen).</summary>
    [HttpDelete("{id:int}/collaborators/{userId:int}")]
    public async Task<IActionResult> RemoveCollaborator(int id, int userId)
        => await _worksheets.RemoveCollaboratorAsync(GetUserId(), id, userId) ? NoContent() : SheetNotFound();
}
