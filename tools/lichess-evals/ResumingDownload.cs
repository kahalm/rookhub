using System.Net;
using System.Net.Http.Headers;

namespace RookHub.Tools.LichessEvals;

/// <summary>
/// Download als Strom, der nach einer Unterbrechung an derselben Stelle weiterliest: 22 GB am Stück gehen sonst bei jedem
/// Verbindungsabbruch von vorn los. Ändert sich die Datei unterwegs, bricht er ab.
/// </summary>
public sealed class ResumingDownload(HttpClient http, string url, CancellationToken ct = default, long start = 0) : Stream
{
    private const int MaxFailures = 10;
    private HttpResponseMessage? _response;
    private Stream? _body;
    private EntityTagHeaderValue? _tag;
    private long _position = start, _length = -1;
    private int _failures;

    /// <summary>Wartezeit nach dem n-ten Fehler in Folge. Setzbar für Tests.</summary>
    public Func<int, TimeSpan> Pause { get; set; } = n => TimeSpan.FromSeconds(Math.Min(60, 2 << n));

    public int Resumed { get; private set; }

    public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));

    public override int Read(Span<byte> buffer)
    {
        while (_length < 0 || _position < _length)
        {
            ct.ThrowIfCancellationRequested();
            try
            {
                _body ??= Open();
                var read = _body.Read(buffer);
                if (read == 0 && _position < _length) throw new IOException("Verbindung vor dem Dateiende geschlossen.");
                _position += read;
                if (read > 0) _failures = 0;
                return read;
            }
            catch (Exception e) when (e is IOException or HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
            {
                Close(ref _response, ref _body);
                if (++_failures > MaxFailures) throw new IOException($"Download nach {MaxFailures} Versuchen aufgegeben, Stelle {_position}.", e);
                Resumed++;
                ct.WaitHandle.WaitOne(Pause(_failures));
            }
        }
        return 0;
    }

    private Stream Open()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (_position > 0) request.Headers.Range = new RangeHeaderValue(_position, null);
        var response = http.Send(request, HttpCompletionOption.ResponseHeadersRead, ct);
        _response = response;
        if ((int)response.StatusCode is 408 or 429 or >= 500) throw new IOException($"Server antwortet {(int)response.StatusCode}.");
        var first = _length < 0;
        if (_position > 0 && (response.StatusCode != HttpStatusCode.PartialContent || (!first && !Equals(response.Headers.ETag, _tag))))
            throw new InvalidDataException("Die Datei hat sich geändert oder der Server setzt nicht fort. Bitte neu starten.");
        if (!response.IsSuccessStatusCode) throw new InvalidDataException($"{url}: {(int)response.StatusCode}");
        if (first)
        {
            _tag = response.Headers.ETag;
            _length = response.Content.Headers.ContentLength + _position ?? throw new InvalidDataException("Der Server nennt keine Länge.");
        }
        return response.Content.ReadAsStream(ct);
    }

    private static void Close(ref HttpResponseMessage? response, ref Stream? body)
    {
        body?.Dispose();
        response?.Dispose();
        (response, body) = (null, null);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) Close(ref _response, ref _body);
        base.Dispose(disposing);
    }

    public override long Length => _length;
    public override long Position { get => _position; set => throw new NotSupportedException(); }
    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override void Flush() { }
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
}
