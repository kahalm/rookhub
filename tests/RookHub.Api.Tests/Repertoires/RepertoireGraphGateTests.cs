using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Stellungsgraphen in Anfragen: je Konto nur wenige zugleich, weitere warten; andere Konten sind nicht betroffen.</summary>
public class RepertoireGraphGateTests
{
    [Fact]
    public async Task Enter_WaitsPerAccount_OthersPass()
    {
        var gate = new RepertoireGraphGate(2);
        var a = await gate.EnterAsync(1, CancellationToken.None);
        using var b = await gate.EnterAsync(1, CancellationToken.None);

        var third = gate.EnterAsync(1, CancellationToken.None);
        Assert.False(third.IsCompleted);
        using (await gate.EnterAsync(2, CancellationToken.None)) { }

        a.Dispose();
        a.Dispose();   // doppelt zurückgeben schafft keinen zweiten Platz
        using var c = await third.WaitAsync(TimeSpan.FromSeconds(30));
        Assert.False(gate.EnterAsync(1, new CancellationTokenSource(TimeSpan.FromMilliseconds(50)).Token).IsCompleted);
    }

    [Fact]
    public async Task Enter_Canceled_Throws_AndTakesNoSlot()
    {
        var gate = new RepertoireGraphGate(1);
        var held = await gate.EnterAsync(1, CancellationToken.None);
        using var cts = new CancellationTokenSource(20);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => gate.EnterAsync(1, cts.Token));
        held.Dispose();
        using var again = await gate.EnterAsync(1, CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(30));
    }
}
