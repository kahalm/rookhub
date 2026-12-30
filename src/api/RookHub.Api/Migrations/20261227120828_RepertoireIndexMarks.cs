using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoireIndexMarks : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Idempotent (MariaDB-DDL ist nicht transaktional): ein abgebrochener Start darf den nächsten nicht sperren.
            migrationBuilder.Sql("ALTER TABLE `RepertoireIndexStates` ADD COLUMN IF NOT EXISTS `MarksVersion` int NOT NULL DEFAULT 0;");

            migrationBuilder.Sql(@"CREATE TABLE IF NOT EXISTS `RepertoireIndexMarks` (
    `KeyHash` bigint NOT NULL,
    `RepertoireId` int NOT NULL,
    `GameIndex` int NOT NULL,
    `Uci` varchar(5) CHARACTER SET utf8mb4 NOT NULL,
    `Sign` tinyint unsigned NOT NULL,
    `Evaluation` tinyint unsigned NOT NULL,
    CONSTRAINT `PK_RepertoireIndexMarks` PRIMARY KEY (`KeyHash`, `RepertoireId`, `GameIndex`, `Uci`, `Sign`, `Evaluation`),
    KEY `IX_RepertoireIndexMarks_RepertoireId` (`RepertoireId`)
) CHARACTER SET=utf8mb4;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TABLE IF EXISTS `RepertoireIndexMarks`;");
            migrationBuilder.Sql("ALTER TABLE `RepertoireIndexStates` DROP COLUMN IF EXISTS `MarksVersion`;");
        }
    }
}
