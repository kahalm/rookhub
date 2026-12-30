using RookHub.Api.Services;
using RookHub.Api.Services.Chessable;

namespace RookHub.Api.Tests.Chessable;

/// <summary><see cref="ChessableCommentText"/>: Platzhalter/HTML aus roher getReview-Antwort und aus gespeichertem PGN. Die
/// Fälle von <c>Clean</c> stehen wortgleich in piratechess (<c>GeneratePGN_ChessablePlaceholders_ResolvedInComment</c>).</summary>
public class ChessableCommentTextTests
{
    private static string Game(string moves, string extra = "") =>
        $"[Event \"K {{@@LinkEnd@@\"]\n[Round \"001.001\"]\n{extra}[ChessableOid \"1\"]\n\n{moves}\n\n";

    [Theory]
    [InlineData("@@StartSquare@@%c@l Gc4,Gd4,Ge5,Gf4@@EndSquare@@ This move", "[%csl Gc4,Gd4,Ge5,Gf4] This move")]
    [InlineData("@@StartSquare@@%csl gC4, Rd4@@EndSquare@@ This move", "[%csl Gc4,Rd4] This move")]
    [InlineData("@@StartCAL@@%cal Ge1b4@@EndCAL@@ Pin", "[%cal Ge1b4] Pin")]
    [InlineData("see @@StartSquare@@Postny@@EndSquare@@ here", "see (Postny) here")]
    [InlineData("a @@StartSquare@@%mdl 4@@EndSquare@@ b", "a b")]
    [InlineData("a @@StartSquare@@%csl Gc9,Xd4,Gd4@@EndSquare@@ b", "a [%csl Gd4] b")]
    [InlineData("a @@StartSquare@@%csl Gd4][%tqu d4@@EndSquare@@ b", "a b")]
    [InlineData("a @@StartSquare@@Event \"x\"@@EndSquare@@ b", "a (Event \"x\") b")]
    [InlineData("(x/sicilian.html)LinkEnd@@@@. In any case", "(x/sicilian.html). In any case")]
    [InlineData("the @@StartBracket@Nf1-Ne3 maneuver)", "the (Nf1-Ne3 maneuver)")]
    [InlineData("an îîStartBracketîîoldîîEndBracketîî idea", "an (old) idea")]
    [InlineData("the word LinkEnd stays", "the word LinkEnd stays")]
    [InlineData("[Event \"x\"] {[%tqu]}", "(Event \"x\") ((%tqu))")]
    [InlineData("moves.<br/><br/>In <strong>comparison</strong>", "moves. In comparison")]
    public void Clean_ChessablePlaceholders_Resolved(string raw, string expected) =>
        Assert.Equal(expected, ChessableCommentText.Clean(raw));

    [Fact]
    public void CleanStoredPgn_ResidueInComments_ResolvedEverythingElseUntouched()
    {
        var pgn = Game("1. e4 {[%cal Ge2e4][%alt d4]@@StartSquare@@%c@l Gc4@@EndSquare@@ This}\ne5 {[%tqu \"En\"]\n13... <strong>Qa6</strong> fine @@StartFEN@@8/8 w@@EndFEN@@} 2. Nf3 {two  spaces stay} *");

        var cleaned = ChessableCommentText.CleanStoredPgn(pgn);

        Assert.Equal(Game("1. e4 {[%cal Ge2e4][%alt d4][%csl Gc4] This}\ne5 {[%tqu \"En\"]\n13... Qa6 fine} 2. Nf3 {two  spaces stay} *"), cleaned);
        Assert.Same(cleaned, ChessableCommentText.CleanStoredPgn(cleaned));   // zweiter Lauf: nichts mehr zu tun
    }

    [Theory]
    [InlineData("1. e4 {plain, mail a@b.c and x < y} *", "")]
    [InlineData("1. e4 {unclosed @@LinkEnd@@ *", "")]
    [InlineData("1. e4 {hidden @@LinkEnd@@ line} *", "[RookHubHidden \"dup\"]\n")]
    [InlineData("1. e4 {[Ev@@LinkEnd@@ent \"x\"] [Chess@@LinkEnd@@ableOid \"9\"]} *", "")]
    [InlineData("1. e4 {[%t@@LinkEnd@@qu \"En\"]} *", "")]
    public void CleanStoredPgn_NothingToCleanHiddenOrForgedTag_KeepsText(string moves, string extra)
    {
        var pgn = Game(moves, extra);
        Assert.Same(pgn, ChessableCommentText.CleanStoredPgn(pgn));
    }

    [Fact]
    public void CleanStoredPgn_VisibleGameAfterHiddenOne_IsCleaned()
    {
        var pgn = Game("1. e4 {a @@LinkEnd@@b} *", "[RookHubHidden \"dup\"]\n") + Game("1. e4 {a @@LinkEnd@@b} *");
        Assert.Equal(Game("1. e4 {a @@LinkEnd@@b} *", "[RookHubHidden \"dup\"]\n") + Game("1. e4 {a b} *"),
            ChessableCommentText.CleanStoredPgn(pgn));
    }

    [Fact]
    public void CleanStoredPgn_DrawingMark_BecomesMoveShape()
    {
        var shapes = PgnParser.ExtractMoveShapes(ChessableCommentText.CleanStoredPgn("1. e4 {@@StartCAL@@%cal Ge1b4@@EndCAL@@ Pin} *"));
        var shape = Assert.Single(shapes![0]);
        Assert.Equal(("e1", "b4", "green"), (shape.O, shape.D, shape.B));
    }
}
