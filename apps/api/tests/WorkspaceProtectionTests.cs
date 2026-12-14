using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;
using Xunit;

namespace Klasownia.Api.Tests;

public sealed class WorkspaceProtectionTests
{
    [Fact]
    public void EmptyWorkspaceIdIsRejectedBeforeEncryption()
    {
        Assert.Throws<ArgumentException>(() => new Workspace(Guid.Empty));
    }

    [Fact]
    public void WorkspaceKeysCannotBeSwappedOrSilentlyReplaced()
    {
        var provider = new EphemeralDataProtectionProvider();
        var workspace = new Workspace(Guid.NewGuid());
        var other = new Workspace(Guid.NewGuid());
        var document = new WorkspaceDocument(workspace, provider, "lesson:123", "synthetic"u8);
        using var key = other.OpenKey(provider, createIfMissing: true);
        Assert.ThrowsAny<CryptographicException>(() => document.Read(other, provider));

        workspace.WrappedKey!.CopyTo(other.WrappedKey!, 0);
        Assert.ThrowsAny<CryptographicException>(() => other.OpenKey(provider, createIfMissing: true));
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    public void BlankDocumentKeyIsRejectedBeforeEncryption(string key)
    {
        var provider = new EphemeralDataProtectionProvider();
        var workspace = new Workspace(Guid.NewGuid());
        Assert.Throws<ArgumentException>(() => new WorkspaceDocument(workspace, provider, key, "synthetic"u8));
        Assert.Null(workspace.WrappedKey);
    }

    [Theory]
    [InlineData("conflict:123")]
    [InlineData("lesson:456")]
    [InlineData("lesson:123:456")]
    public void MovingCiphertextToAnotherKeyFailsAuthentication(string key)
    {
        var provider = new EphemeralDataProtectionProvider();
        var workspace = new Workspace(Guid.NewGuid());
        var first = new WorkspaceDocument(workspace, provider, "lesson:123", "synthetic"u8);
        var second = new WorkspaceDocument(workspace, provider, key, "synthetic"u8);
        Assert.NotEqual(first.Nonce, second.Nonce);
        first.Nonce.CopyTo(second.Nonce, 0);
        first.Tag.CopyTo(second.Tag, 0);
        first.Ciphertext.CopyTo(second.Ciphertext, 0);
        Assert.ThrowsAny<CryptographicException>(() => second.Read(workspace, provider));
    }
}
