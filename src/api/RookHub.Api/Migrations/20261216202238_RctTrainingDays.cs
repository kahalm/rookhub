using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RctTrainingDays : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Rechenzeit aus RCT je Konto und UTC-Tag. Idempotent (MariaDB-DDL ist nicht transaktional).
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `RctTrainingDays` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `Day` date NOT NULL,
    `Seconds` int NOT NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_RctTrainingDays` PRIMARY KEY (`Id`),
    CONSTRAINT `FK_RctTrainingDays_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
            migrationBuilder.Sql("CREATE UNIQUE INDEX IF NOT EXISTS `IX_RctTrainingDays_UserId_Day` ON `RctTrainingDays` (`UserId`, `Day`);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "RctTrainingDays");
        }
    }
}
