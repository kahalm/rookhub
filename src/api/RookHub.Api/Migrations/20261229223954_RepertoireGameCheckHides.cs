using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoireGameCheckHides : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // „Partien prüfen“: ausgeblendete Abweichungen. Idempotent (MariaDB-DDL ist nicht transaktional).
            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `RepertoireGameCheckHides` (
    `Id` int NOT NULL AUTO_INCREMENT,
    `UserId` int NOT NULL,
    `Color` varchar(1) CHARACTER SET utf8mb4 NOT NULL,
    `KeyHash` bigint NOT NULL,
    `Uci` varchar(5) CHARACTER SET utf8mb4 NOT NULL,
    `CreatedAt` datetime(6) NOT NULL,
    CONSTRAINT `PK_RepertoireGameCheckHides` PRIMARY KEY (`Id`),
    UNIQUE KEY `IX_RepertoireGameCheckHides_UserId_KeyHash_Uci_Color` (`UserId`, `KeyHash`, `Uci`, `Color`),
    CONSTRAINT `FK_RepertoireGameCheckHides_AppUsers_UserId` FOREIGN KEY (`UserId`) REFERENCES `AppUsers` (`Id`) ON DELETE CASCADE
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `RepertoireGameCheckHides`;");
        }
    }
}
