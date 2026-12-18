using System.Buffers;
using System.Collections.ObjectModel;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Klasownia.Api.Sync.Transfer;

/// <summary>BaseCursor is the exact workspace head the caller confirmed, not a local revision.</summary>
internal sealed record FullSet(Guid WorkspaceId, long Generation, Guid MutationId, long BaseCursor,
    FullSet.DocumentSet Documents)
{
    internal const int EntryLimit = 5 * 1024 * 1024;
    internal const int TransferLimit = 100 * 1024 * 1024;

    internal sealed record Document(string Key, int Version,
        [property: JsonConverter(typeof(Utf8Contents))] byte[] Contents);

    internal sealed class TooLargeException(string code, int limit) : Exception
    {
        public string Code { get; } = code;
        public int Limit { get; } = limit;
    }

    // Decode the wire string straight to UTF-8. Never allocate a UTF-16 copy of a large payload.
    private sealed class Utf8Contents : JsonConverter<byte[]>
    {
        // Avoid retaining one large scratch buffer per worker thread across async reads.
        private static readonly ArrayPool<byte> Scratch = ArrayPool<byte>.Create(EntryLimit, 1);

        public override byte[] Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            if (reader.TokenType != JsonTokenType.String)
            {
                throw new JsonException();
            }
            var size = reader.HasValueSequence ? reader.ValueSequence.Length : reader.ValueSpan.Length;
            var buffer = Scratch.Rent((int)Math.Min(size, EntryLimit));
            try
            {
                var length = reader.CopyString(buffer);
                if (length > EntryLimit)
                {
                    throw new TooLargeException("entryTooLarge", EntryLimit);
                }
                return buffer[..length];
            }
            catch (ArgumentException)
            {
                throw new TooLargeException("entryTooLarge", EntryLimit);
            }
            catch (InvalidOperationException)
            {
                throw new JsonException();
            }
            finally
            {
                Scratch.Return(buffer, clearArray: true);
            }
        }

        public override void Write(Utf8JsonWriter writer, byte[] value, JsonSerializerOptions options) =>
            writer.WriteStringValue(value);
    }

    /// <summary>Bound decoded transfer bytes as the JSON array arrives, before taking the write lock.</summary>
    internal sealed class DocumentSet() : KeyedCollection<string, Document>(StringComparer.Ordinal)
    {
        private long _totalBytes;

        protected override string GetKeyForItem(Document item) => item.Key;

        protected override void InsertItem(int index, Document item)
        {
            // The longest split key is "cabinet:" followed by a 128-character ID.
            if (item is null || item.Version != 1 || item.Key.Length is 0 or > 136 ||
                item.Contents.Length < 2 || Contains(item.Key))
            {
                throw new JsonException();
            }
            _totalBytes += item.Contents.Length;
            if (_totalBytes > TransferLimit)
            {
                throw new TooLargeException("transferTooLarge", TransferLimit);
            }
            base.InsertItem(index, item);
        }
    }

    public bool IsValid() => WorkspaceId != Guid.Empty && MutationId != Guid.Empty &&
        Generation is >= 0 and <= SyncCommand.MaxCounter && BaseCursor is >= 0 and <= SyncCommand.MaxCounter &&
        Documents.Contains("index") && Documents.Contains("timer");

    /// <summary>Bind the receipt to the operation, authenticated device and length-prefixed save values.</summary>
    public byte[] Hash(bool restore, Guid deviceId)
    {
        using var hash = SHA256.Create();
        using var stream = new CryptoStream(Stream.Null, hash, CryptoStreamMode.Write);
        using var writer = new BinaryWriter(stream);
        writer.Write(restore ? "restore" : "initial-upload");
        writer.Write(deviceId.ToByteArray());
        writer.Write(WorkspaceId.ToByteArray());
        writer.Write(Generation);
        writer.Write(MutationId.ToByteArray());
        writer.Write(BaseCursor);
        foreach (var document in Documents)
        {
            writer.Write(document.Key);
            writer.Write(document.Version);
            writer.Write(document.Contents.Length);
            writer.Write(document.Contents);
        }
        stream.FlushFinalBlock();
        return hash.Hash!;
    }
}
