using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class PositionEvaluations : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `PositionEvaluations` (
    `Id` bigint NOT NULL AUTO_INCREMENT,
    `UserId` int NULL,
    `KeyHash` bigint NOT NULL,
    `Cp` int NULL,
    `Mate` int NULL,
    `Depth` int NOT NULL,
    `Engine` varchar(60) CHARACTER SET utf8mb4 NOT NULL,
    `Source` tinyint unsigned NOT NULL,
    `UpdatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_PositionEvaluations` PRIMARY KEY (`Id`),
    UNIQUE KEY `IX_PositionEvaluations_UserId_KeyHash` (`UserId`, `KeyHash`),
    KEY `IX_PositionEvaluations_UserId_UpdatedAt` (`UserId`, `UpdatedAt`),
    CONSTRAINT `FK_PositionEvaluations_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `PositionEvaluations`;");
        }
    }
}
