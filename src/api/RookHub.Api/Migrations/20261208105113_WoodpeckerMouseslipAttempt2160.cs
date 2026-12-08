using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <summary>Vierter Mausrutscher (Woodpecker Aufgabe 112, Zyklus 6), wie <see cref="WoodpeckerMouseslipAttempts"/>: zählt
    /// nachträglich als gelöst (Wunsch des Nutzers 08.12.2026). Alle Werte sind Bedingung, trifft nur diese Zeile auf Prod.</summary>
    public partial class WoodpeckerMouseslipAttempt2160 : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(@"UPDATE `WoodpeckerAttempts` SET `Solved` = 1
WHERE `Id` = 2160 AND `PlanId` = 1 AND `Cycle` = 6 AND `BookId` = 88 AND `BookPuzzleId` = 34971
  AND `Solved` = 0 AND `TimeSeconds` = 21 AND `HintsUsed` = 0 AND `FailedTimeSeconds` IS NULL AND `FailedHintsUsed` IS NULL
  AND `AttemptedAt` = '2026-12-08 10:43:00.055157';");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Datenkorrektur: nichts zurückzustellen.
        }
    }
}
