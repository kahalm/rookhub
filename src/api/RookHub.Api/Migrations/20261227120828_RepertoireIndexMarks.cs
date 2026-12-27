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
            migrationBuilder.AddColumn<int>(
                name: "MarksVersion",
                table: "RepertoireIndexStates",
                type: "int",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateTable(
                name: "RepertoireIndexMarks",
                columns: table => new
                {
                    KeyHash = table.Column<long>(type: "bigint", nullable: false),
                    RepertoireId = table.Column<int>(type: "int", nullable: false),
                    GameIndex = table.Column<int>(type: "int", nullable: false),
                    Uci = table.Column<string>(type: "varchar(5)", maxLength: 5, nullable: false)
                        .Annotation("MySql:CharSet", "utf8mb4"),
                    Sign = table.Column<byte>(type: "tinyint unsigned", nullable: false),
                    Evaluation = table.Column<byte>(type: "tinyint unsigned", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_RepertoireIndexMarks", x => new { x.KeyHash, x.RepertoireId, x.GameIndex, x.Uci, x.Sign, x.Evaluation });
                })
                .Annotation("MySql:CharSet", "utf8mb4");

            migrationBuilder.CreateIndex(
                name: "IX_RepertoireIndexMarks_RepertoireId",
                table: "RepertoireIndexMarks",
                column: "RepertoireId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "RepertoireIndexMarks");

            migrationBuilder.DropColumn(
                name: "MarksVersion",
                table: "RepertoireIndexStates");
        }
    }
}
