using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class UserProfileMoveNotation : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Zugschreibweise im Profil (null = nie gewählt). Idempotent: MariaDB-DDL ist nicht transaktional.
            migrationBuilder.Sql(
                "ALTER TABLE `UserProfiles` ADD COLUMN IF NOT EXISTS `MoveNotation` varchar(12) CHARACTER SET utf8mb4 NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "MoveNotation",
                table: "UserProfiles");
        }
    }
}
