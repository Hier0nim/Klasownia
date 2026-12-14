using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api;

[PrimaryKey(nameof(WorkspaceId), nameof(Key))]
internal sealed class WorkspaceDocument
{
    private WorkspaceDocument() { }

    public Guid WorkspaceId { get; private init; }

    /// <summary>Opaque browser key including any namespace. Never use a teaching name or title.</summary>
    public string Key { get; private init; } = null!;

    public byte[] Nonce { get; private init; } = [];
    public byte[] Tag { get; private init; } = [];
    public byte[] Ciphertext { get; private init; } = [];

    /// <summary>Save the tracked workspace and its first document in the same transaction.</summary>
    public WorkspaceDocument(Workspace workspace, IDataProtectionProvider provider,
        string key, ReadOnlySpan<byte> plaintext)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(key);
        WorkspaceId = workspace.Id;
        Key = key;
        using var cipher = workspace.OpenKey(provider, createIfMissing: true);
        Nonce = RandomNumberGenerator.GetBytes(12);
        Tag = new byte[16];
        Ciphertext = new byte[plaintext.Length];
        cipher.Encrypt(Nonce, plaintext, Ciphertext, Tag, AssociatedData());
    }

    public byte[] Read(Workspace workspace, IDataProtectionProvider provider)
    {
        using var cipher = workspace.OpenKey(provider);
        var plaintext = new byte[Ciphertext.Length];
        cipher.Decrypt(Nonce, Ciphertext, Tag, plaintext, AssociatedData());
        return plaintext;
    }

    private byte[] AssociatedData() => Encoding.UTF8.GetBytes($"Document.v1:{WorkspaceId:D}:{Key}");
}
