using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api;

[PrimaryKey(nameof(WorkspaceId), nameof(Key))]
internal sealed class WorkspaceDocument
{
    private WorkspaceDocument() { }

    public Guid WorkspaceId { get; private init; }

    /// <summary>Opaque browser key including any namespace. Never use a teaching name or title.</summary>
    public string Key { get; private init; } = null!;
    public int Version { get; private init; } = 1;
    public long Revision { get; private init; }
    public DateTime? DeletedUtc { get; private init; }

    public byte[] Nonce { get; private init; } = [];
    public byte[] Tag { get; private init; } = [];
    public byte[] Ciphertext { get; private init; } = [];

    internal static WorkspaceDocument Encrypted(Workspace workspace, string key, ReadOnlySpan<byte> plaintext,
        AesGcm cipher)
    {
        var row = new WorkspaceDocument
        {
            WorkspaceId = workspace.Id,
            Key = key,
            Revision = workspace.Cursor,
            Nonce = RandomNumberGenerator.GetBytes(12),
            Tag = new byte[16],
            Ciphertext = new byte[plaintext.Length],
        };
        cipher.Encrypt(row.Nonce, plaintext, row.Ciphertext, row.Tag, row.AssociatedData());
        return row;
    }

    internal static WorkspaceDocument Tombstone(Workspace workspace, string key, DateTime deletedUtc) => new()
    {
        WorkspaceId = workspace.Id,
        Key = key,
        Revision = workspace.Cursor,
        DeletedUtc = deletedUtc,
    };

    internal byte[] Decrypt(AesGcm cipher)
    {
        var plaintext = new byte[Ciphertext.Length];
        cipher.Decrypt(Nonce, Ciphertext, Tag, plaintext, AssociatedData());
        return plaintext;
    }

    private byte[] AssociatedData() => Encoding.UTF8.GetBytes($"Document.v1:{WorkspaceId:D}:{Key}");
}
