using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api;

/// <summary>One workspace operation. The caller owns tracking, cursor advancement and the transaction.</summary>
internal sealed class WorkspaceDocuments(DbSet<WorkspaceDocument> rows, Workspace workspace,
    IDataProtectionProvider provider) : IDisposable
{
    private readonly long _openingCursor = workspace.Cursor;
    private bool _canCreateKey = workspace.Cursor == 0;
    private AesGcm? _cipher;
    private bool _disposed;

    public IQueryable<WorkspaceDocument> Rows
    {
        get
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            return rows.Where(d => d.WorkspaceId == workspace.Id);
        }
    }

    /// <summary>Count live UTF-8 bytes in SQL, excluding rows this commit will replace or delete.</summary>
    public Task<long> LiveBytesExceptAsync(string[] keys, CancellationToken cancellationToken) =>
        Rows.Where(d => d.DeletedUtc == null && !keys.Contains(d.Key))
            // GCM stores the tag separately, so ciphertext and plaintext have equal lengths.
            .SumAsync(d => (long)d.Ciphertext.Length, cancellationToken);

    /// <summary>Authenticate a live row from this workspace without creating a key.</summary>
    public byte[] Read(WorkspaceDocument row)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        ArgumentException.ThrowIfNullOrWhiteSpace(row.Key);
        if (row.WorkspaceId != workspace.Id || row.DeletedUtc.HasValue)
        {
            throw new ArgumentException("Expected a live document in this workspace.", nameof(row));
        }
        // A live row proves this workspace already had a key, even if opening it fails.
        _canCreateKey = false;
        _cipher ??= workspace.OpenKey(provider);
        return row.Decrypt(_cipher);
    }

    /// <summary>Create an untracked live row. The first write also sets the workspace key envelope.</summary>
    public WorkspaceDocument CreateReplacement(string key, ReadOnlySpan<byte> plaintext)
    {
        ValidateWrite(key);
        _cipher ??= workspace.OpenKey(provider, createIfMissing: _canCreateKey);
        return WorkspaceDocument.Encrypted(workspace, key, plaintext, _cipher);
    }

    /// <summary>Create an untracked revision marker without opening a key or retaining a payload.</summary>
    public WorkspaceDocument CreateTombstone(string key, DateTime deletedUtc)
    {
        ValidateWrite(key);
        return WorkspaceDocument.Tombstone(workspace, key, deletedUtc);
    }

    private void ValidateWrite(string key)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        ArgumentException.ThrowIfNullOrWhiteSpace(key);
        if (workspace.Cursor <= 0 || workspace.Cursor - 1 != _openingCursor)
        {
            throw new InvalidOperationException("Advance the commit cursor exactly once before creating document rows.");
        }
    }

    public void Dispose()
    {
        _disposed = true;
        _cipher?.Dispose();
    }
}
