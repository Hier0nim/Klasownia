namespace Klasownia.Api.Sync;

/// <summary>
/// JsonSerializer buffers incomplete tokens before calling a converter. Bound the bytes between
/// unescaped quotes, including a string without a closing quote, even on chunked requests.
/// The longest valid contents string can use six wire bytes per decoded byte.
/// </summary>
internal sealed class FullSetStream(Stream body) : Stream
{
    internal const int TokenLimit = 6 * SyncLimits.MaxDocumentBytes;
    internal sealed class TokenTooLargeException : Exception;

    private int _length;
    private bool _escaped;

    public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
    {
        var read = await body.ReadAsync(buffer, cancellationToken);
        foreach (var b in buffer.Span[..read])
        {
            if (b == '"' && !_escaped)
            {
                _length = 0;
            }
            else if (++_length > TokenLimit)
            {
                throw new TokenTooLargeException();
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
