using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <summary>Drei Mausrutscher vor 1.124.0 (Woodpecker Aufgaben 142, 103 und 232, Zyklus 6) zählen nachträglich als gelöst
    /// (Wunsch des Nutzers 08.12.2026). Reine Datenkorrektur dieser drei Zeilen; alle Werte sind Bedingung, trifft also nur
    /// Prod und nur unveränderte Versuche. <c>Failed*</c> bleibt leer: so gelten sie als von Haus aus gelöst, „Ab hier gelöst“ stellt sie
    /// nicht zurück.</summary>
    public partial class WoodpeckerMouseslipAttempts : Migration
    {
        private const string Sql = @"UPDATE `WoodpeckerAttempts` SET `Solved` = 1
WHERE `PlanId` = 1 AND `Cycle` = 6 AND `BookId` = 88 AND `Solved` = 0 AND `HintsUsed` = 0
  AND `FailedTimeSeconds` IS NULL AND `FailedHintsUsed` IS NULL
  AND ((`Id` = 1993 AND `BookPuzzleId` = 35001 AND `TimeSeconds` = 6 AND `AttemptedAt` = '2026-12-08 09:59:55.843344')
    OR (`Id` = 2036 AND `BookPuzzleId` = 34962 AND `TimeSeconds` = 17 AND `AttemptedAt` = '2026-12-08 10:12:02.419552')
    OR (`Id` = 2078 AND `BookPuzzleId` = 35091 AND `TimeSeconds` = 14 AND `AttemptedAt` = '2026-12-08 10:23:11.128517'));";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(Sql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Datenkorrektur: nichts zurückzustellen.
        }
    }
}
