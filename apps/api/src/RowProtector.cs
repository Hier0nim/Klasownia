using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace Klasownia.Api;

/// <summary>Owns the workspace cipher for one operation. Scope labels are part of the stored format.</summary>
internal sealed class RowProtector(Guid workspaceId, AesGcm cipher) : IDisposable
{
    internal Cells ForClass(Guid rowId) => new(cipher, $"Row.v1:{workspaceId:D}:class:{rowId:D}");
    internal Cells ForPupil(Guid classId, Guid rowId) =>
        new(cipher, $"Row.v1:{workspaceId:D}:class-pupil:{classId:D}:{rowId:D}");

    public void Dispose() => cipher.Dispose();

    /// <summary>Each blob stores a 12-byte nonce, a 16-byte tag and encrypted UTF-16LE code units.</summary>
    internal readonly struct Cells(AesGcm key, string scope)
    {
        internal byte[] Protect(string field, string value)
        {
            // Preserve arbitrary browser strings, including unpaired surrogates, without replacement.
            var blob = new byte[checked(28 + value.Length * 2)];
            var nonce = blob.AsSpan(0, 12);
            RandomNumberGenerator.Fill(nonce);
            var data = blob.AsSpan(28);
            for (var i = 0; i < value.Length; i++)
            {
                BinaryPrimitives.WriteUInt16LittleEndian(data[(i * 2)..], value[i]);
            }
            key.Encrypt(nonce, data, data, blob.AsSpan(12, 16), Encoding.ASCII.GetBytes($"{scope}:{field}"));
            return blob;
        }

        internal string Read(string field, byte[] blob)
        {
            if (blob.Length < 28 || blob.Length % 2 != 0)
            {
                throw new CryptographicException("Invalid protected field length.");
            }
            var data = new byte[blob.Length - 28];
            try
            {
                key.Decrypt(blob.AsSpan(0, 12), blob.AsSpan(28), blob.AsSpan(12, 16), data,
                    Encoding.ASCII.GetBytes($"{scope}:{field}"));
                return string.Create(data.Length / 2, data, static (chars, bytes) =>
                {
                    for (var i = 0; i < chars.Length; i++)
                    {
                        chars[i] = (char)BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(i * 2));
                    }
                });
            }
            finally
            {
                CryptographicOperations.ZeroMemory(data);
            }
        }
    }
}
