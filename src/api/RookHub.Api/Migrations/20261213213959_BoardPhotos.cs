using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class BoardPhotos : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // „Stellung aus Bild“: Buchungen je Lesung (kein Bild) und der Monatsverbrauch über alle Konten. Idempotent
            // (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `BoardPhotoMonths` (
    `Month` int NOT NULL,
    `SpentMicroUsd` bigint NOT NULL,
    CONSTRAINT `PK_BoardPhotoMonths` PRIMARY KEY (`Month`)
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `BoardPhotoReads` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NULL,
    `CreatedAt` datetime(6) NOT NULL,
    `CostMicroUsd` bigint NOT NULL,
    `InputTokens` int NOT NULL,
    `OutputTokens` int NOT NULL,
    `Model` varchar(60) CHARACTER SET utf8mb4 NOT NULL,
    `Error` varchar(40) CHARACTER SET utf8mb4 NULL,
    CONSTRAINT `PK_BoardPhotoReads` PRIMARY KEY (`Id`),
    CONSTRAINT `FK_BoardPhotoReads_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE SET NULL
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql(
                "CREATE INDEX IF NOT EXISTS `IX_BoardPhotoReads_UserId_CreatedAt` ON `BoardPhotoReads` (`UserId`, `CreatedAt`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "BoardPhotoMonths");

            migrationBuilder.DropTable(
                name: "BoardPhotoReads");
        }
    }
}
