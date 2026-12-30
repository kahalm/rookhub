using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace RookHub.Api.Migrations
{
    /// <inheritdoc />
    public partial class UserVideoSharedProgress : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "UserVideoSharedProgress",
                columns: table => new
                {
                    UserId = table.Column<int>(type: "int", nullable: false),
                    UserVideoId = table.Column<int>(type: "int", nullable: false),
                    PositionSec = table.Column<double>(type: "double", nullable: false),
                    DurationSec = table.Column<double>(type: "double", nullable: false),
                    WatchedAt = table.Column<DateTime>(type: "datetime(6)", nullable: true),
                    UpdatedAt = table.Column<DateTime>(type: "datetime(6)", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_UserVideoSharedProgress", x => new { x.UserId, x.UserVideoId });
                    table.ForeignKey(
                        name: "FK_UserVideoSharedProgress_AppUsers_UserId",
                        column: x => x.UserId,
                        principalTable: "AppUsers",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_UserVideoSharedProgress_UserVideos_UserVideoId",
                        column: x => x.UserVideoId,
                        principalTable: "UserVideos",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                })
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.CreateIndex(
                name: "IX_UserVideoSharedProgress_UserVideoId",
                table: "UserVideoSharedProgress",
                column: "UserVideoId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "UserVideoSharedProgress");
        }
    }
}
