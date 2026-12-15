using System.Buffers;
using System.Collections.ObjectModel;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Klasownia.Api.Sync;

/// <summary>BaseCursor is the exact workspace head the caller confirmed, not a local revision.</summary>
internal sealed record FullSet(Guid WorkspaceId, long Generation, Guid MutationId, long BaseCursor,
    FullSet.DocumentSet Documents)
{
    internal sealed record Document(string Key, int Version,
        [property: JsonConverter(typeof(Utf8Contents))] byte[] Contents);

    // Decode the wire string straight to UTF-8. Never allocate a UTF-16 copy of a large payload.
    private sealed class Utf8Contents : JsonConverter<byte[]>
    {
        // Avoid retaining one large scratch buffer per worker thread across async reads.
        private static readonly ArrayPool<byte> Scratch = ArrayPool<byte>.Create(SyncEndpoints.DocumentLimit, 1);

        public override byte[] Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            if (reader.TokenType != JsonTokenType.String)
            {
                throw new JsonException();
            }
            var size = reader.HasValueSequence ? reader.ValueSequence.Length : reader.ValueSpan.Length;
            if (size > 6 * SyncEndpoints.DocumentLimit)
            {
                throw new BadHttpRequestException("Document too large", StatusCodes.Status413PayloadTooLarge);
            }
            var buffer = Scratch.Rent((int)Math.Min(size, SyncEndpoints.DocumentLimit));
            try
            {
                var length = reader.CopyString(buffer);
                if (length > SyncEndpoints.DocumentLimit)
                {
                    throw new BadHttpRequestException("Document too large", StatusCodes.Status413PayloadTooLarge);
                }
                return buffer[..length];
            }
            catch (ArgumentException)
            {
                throw new BadHttpRequestException("Document too large", StatusCodes.Status413PayloadTooLarge);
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

    /// <summary>Enforce the live byte budget as the JSON array arrives, before taking the write lock.</summary>
    internal sealed class DocumentSet() : KeyedCollection<string, Document>(StringComparer.Ordinal)
    {
        private long _total;

        protected override string GetKeyForItem(Document item) => item.Key;

        protected override void InsertItem(int index, Document item)
        {
            if (item is null || item.Version != 1 || !Mutation.ValidKey(item.Key) || Contains(item.Key))
            {
                throw new JsonException();
            }
            _total += item.Contents.Length;
            if (_total > SyncEndpoints.WorkspaceLimit)
            {
                throw new BadHttpRequestException("Workspace too large", StatusCodes.Status413PayloadTooLarge);
            }
            if (!Mutation.ValidContents(item.Contents, checkEscapedStrings: true) ||
                !TeachingSet.ValidDocument(item.Key, item.Contents))
            {
                throw new JsonException();
            }
            base.InsertItem(index, item);
        }
    }

    public bool IsValid() => WorkspaceId != Guid.Empty && MutationId != Guid.Empty &&
        Generation is >= 0 and <= Mutation.MaxCounter && BaseCursor is >= 0 and <= Mutation.MaxCounter &&
        TeachingSet.Complete(Documents);

    /// <summary>Length-prefix variable fields and distinguish both operations from v1 JSON mutations.</summary>
    public byte[] Hash(bool restore)
    {
        using var hash = SHA256.Create();
        using var stream = new CryptoStream(Stream.Null, hash, CryptoStreamMode.Write);
        using var writer = new BinaryWriter(stream);
        writer.Write(restore ? "restore.v1" : "initial-upload.v1");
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
