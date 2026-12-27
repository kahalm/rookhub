namespace RookHub.Api.Tests;

public class ManualTimeProviderTests
{
    [Fact]
    public void Advance_FiresOnlyWhatIsDue_AndATimerSetAgainStartsOver()
    {
        var time = new ManualTimeProvider();
        var start = time.GetUtcNow();
        using var cts = new CancellationTokenSource(Timeout.InfiniteTimeSpan, time);

        time.Advance(TimeSpan.FromHours(1));
        Assert.False(cts.IsCancellationRequested); // nicht gestellt

        cts.CancelAfter(TimeSpan.FromSeconds(30));
        time.Advance(TimeSpan.FromSeconds(29));
        Assert.False(cts.IsCancellationRequested);

        cts.CancelAfter(TimeSpan.FromSeconds(30)); // neu gestellt: die Frist beginnt von vorn
        time.Advance(TimeSpan.FromSeconds(29));
        Assert.False(cts.IsCancellationRequested);

        time.Advance(TimeSpan.FromSeconds(1));
        Assert.True(cts.IsCancellationRequested);
        Assert.Equal(start + TimeSpan.FromHours(1) + TimeSpan.FromSeconds(59), time.GetUtcNow());
    }

    [Fact]
    public void Advance_ADisposedTimerStaysSilent()
    {
        var time = new ManualTimeProvider();
        var fired = 0;
        var timer = time.CreateTimer(_ => fired++, null, TimeSpan.FromSeconds(5), Timeout.InfiniteTimeSpan);
        timer.Dispose();

        time.Advance(TimeSpan.FromSeconds(10));

        Assert.Equal(0, fired);
    }
}
