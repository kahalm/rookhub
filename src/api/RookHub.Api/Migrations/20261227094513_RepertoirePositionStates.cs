using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class RepertoirePositionStates : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "PositionsTakenOverAt",
                table: "RepertoireTrainingPrefs",
                type: "datetime(6)",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "RepertoirePositionStates",
                columns: table => new
                {
                    UserId = table.Column<int>(type: "int", nullable: false),
                    KeyHash = table.Column<long>(type: "bigint", nullable: false),
                    Move = table.Column<string>(type: "varchar(5)", maxLength: 5, nullable: false)
                        .Annotation("MySql:CharSet", "utf8mb4"),
                    Level = table.Column<int>(type: "int", nullable: false),
                    Reps = table.Column<int>(type: "int", nullable: false),
                    Lapses = table.Column<int>(type: "int", nullable: false),
                    DueAt = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    LastReviewedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false),
                    FromRepertoireId = table.Column<int>(type: "int", nullable: false),
                    FromCardKey = table.Column<string>(type: "varchar(120)", maxLength: 120, nullable: false)
                        .Annotation("MySql:CharSet", "utf8mb4")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_RepertoirePositionStates", x => new { x.UserId, x.KeyHash, x.Move });
                    table.ForeignKey(
                        name: "FK_RepertoirePositionStates_AppUsers_UserId",
                        column: x => x.UserId,
                        principalTable: "AppUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                })
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.CreateIndex(
                name: "IX_RepertoirePositionStates_UserId_FromRepertoireId",
                table: "RepertoirePositionStates",
                columns: new[] { "UserId", "FromRepertoireId" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "RepertoirePositionStates");

            migrationBuilder.DropColumn(
                name: "PositionsTakenOverAt",
                table: "RepertoireTrainingPrefs");
        }
    }
}
