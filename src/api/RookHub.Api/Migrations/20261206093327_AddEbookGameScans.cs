using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class AddEbookGameScans : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Partie-Erkennung im Buchtext (1.110.0): ein Stand je Buch. Idempotent (MariaDB-DDL ist nicht transaktional,
            // siehe RepertoireFileHasChessableOid): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `EbookGameScans` (
    `EbookId` int NOT NULL,
    `Version` int NOT NULL,
    `DiagramHash` varchar(32) CHARACTER SET utf8mb4 NOT NULL,
    `Status` varchar(20) CHARACTER SET utf8mb4 NOT NULL,
    `Games` int NOT NULL,
    `Linked` int NOT NULL,
    `ScannedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_EbookGameScans` PRIMARY KEY (`EbookId`),
    CONSTRAINT `FK_EbookGameScans_Ebooks_EbookId` FOREIGN KEY (`EbookId`) REFERENCES `Ebooks` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `EbookGameScans`;");
        }
    }
}
