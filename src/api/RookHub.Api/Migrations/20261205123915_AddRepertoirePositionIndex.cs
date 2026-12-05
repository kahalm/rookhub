using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddRepertoirePositionIndex : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Dauerhafter Stellungsindex der Suche „In welchen Repertoires?" (1.106.0). Nur leere Tabellen — gefüllt wird
            // im Hintergrund (RepertoirePositionIndexWorker), der Start wartet nicht. Idempotent (MariaDB-DDL ist nicht
            // transaktional, siehe RepertoireFileHasChessableOid): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `RepertoireIndexLines` (
    `RepertoireId` int NOT NULL,
    `GameIndex` int NOT NULL,
    `Chapter` varchar(300) CHARACTER SET utf8mb4 NOT NULL,
    `LineName` varchar(300) CHARACTER SET utf8mb4 NOT NULL,
    CONSTRAINT `PK_RepertoireIndexLines` PRIMARY KEY (`RepertoireId`, `GameIndex`)
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `RepertoireIndexPositions` (
    `KeyHash` bigint NOT NULL,
    `RepertoireId` int NOT NULL,
    `GameIndex` int NOT NULL,
    `Ply` int NOT NULL,
    CONSTRAINT `PK_RepertoireIndexPositions` PRIMARY KEY (`KeyHash`, `RepertoireId`, `GameIndex`)
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `RepertoireIndexStates` (
    `RepertoireId` int NOT NULL,
    `SourceUpdatedAt` datetime(6) NOT NULL,
    `Version` int NOT NULL,
    `Complete` tinyint(1) NOT NULL,
    `Lines` int NOT NULL,
    `Positions` int NOT NULL,
    `Truncated` tinyint(1) NOT NULL,
    `IndexedAt` datetime(6) NOT NULL,
    `BuildMs` int NOT NULL,
    CONSTRAINT `PK_RepertoireIndexStates` PRIMARY KEY (`RepertoireId`)
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_RepertoireIndexPositions_RepertoireId` ON `RepertoireIndexPositions` (`RepertoireId`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "RepertoireIndexLines");

            migrationBuilder.DropTable(
                name: "RepertoireIndexPositions");

            migrationBuilder.DropTable(
                name: "RepertoireIndexStates");
        }
    }
}
