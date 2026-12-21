using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class UserVideoProgress : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Abspielstand gesicherter Videos (1.187.0). Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener
            // Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `UserVideoProgress` (
    `UserVideoId` int NOT NULL,
    `PositionSec` double NOT NULL,
    `DurationSec` double NOT NULL,
    `WatchedAt` datetime(6) NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_UserVideoProgress` PRIMARY KEY (`UserVideoId`),
    CONSTRAINT `FK_UserVideoProgress_UserVideos_UserVideoId` FOREIGN KEY (`UserVideoId`) REFERENCES `UserVideos` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `UserVideoProgress`;");
        }
    }
}
