using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class HandoffImpersonation : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Anmelde-Übergabe während einer Impersonation (1.074.0): der Code merkt sich Admin und Ablauf der Impersonation.
            // Idempotent (IF NOT EXISTS, Lehre aus dem Prod-Ausfall 30.11.2026): ein halb angewendeter Lauf sperrt den nächsten Start nicht.
            migrationBuilder.Sql(
                "ALTER TABLE `AuthHandoffTokens` ADD COLUMN IF NOT EXISTS `ImpersonationExpiresAt` datetime(6) NULL, " +
                "ADD COLUMN IF NOT EXISTS `ImpersonatorId` int NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "ImpersonationExpiresAt",
                table: "AuthHandoffTokens");

            migrationBuilder.DropColumn(
                name: "ImpersonatorId",
                table: "AuthHandoffTokens");
        }
    }
}
