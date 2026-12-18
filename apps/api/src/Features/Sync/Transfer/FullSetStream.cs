namespace Klasownia.Api.Sync.Transfer;

/// <summary>
/// JsonSerializer buffers incomplete tokens before calling a converter. Bound the bytes between
/// unescaped quotes, including a string without a closing quote, even on chunked requests.
/// The longest valid contents string can use six wire bytes per decoded byte.
/// </summary>
internal sealed class FullSetStream(Stream body) : Stream
{
    internal const int TokenLimit = 30 * 1024 * 1024;
    internal const int RequestLimit = 616 * 1024 * 1024;

    private long _total;
    private int _length;
    private bool _escaped;

    public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
    {
        var read = await body.ReadAsync(buffer, cancellationToken);
        _total += read;
        if (_total > RequestLimit)
        {
            throw new FullSet.TooLargeException("requestTooLarge", RequestLimit);
        }
        foreach (var b in buffer.Span[..read])
        {
            if (b == '"' && !_escaped)
            {
                _length = 0;
            }
            else if (++_length > TokenLimit)
            {
                throw new FullSet.TooLargeException("tokenTooLarge", TokenLimit);
            }
            _escaped = b == '\\' && !_escaped;
        }
        return read;
    }

    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
    public override void Flush() => throw new NotSupportedException();
    public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
}
