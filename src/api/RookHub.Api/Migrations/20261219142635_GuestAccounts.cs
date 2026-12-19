using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class GuestAccounts : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Gastprofile der RepCheck-Erweiterung (1.171.0). Idempotent (MariaDB-DDL ist nicht transaktional).
            migrationBuilder.Sql(@"ALTER TABLE `AppUsers`
    ADD COLUMN IF NOT EXISTS `IsGuest` tinyint(1) NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS `GuestMergedIntoUserId` int NULL,
    ADD COLUMN IF NOT EXISTS `GuestMergedAt` datetime(6) NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "GuestMergedAt",
                table: "AppUsers");

            migrationBuilder.DropColumn(
                name: "GuestMergedIntoUserId",
                table: "AppUsers");

            migrationBuilder.DropColumn(
                name: "IsGuest",
                table: "AppUsers");
        }
    }
}
