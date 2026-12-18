using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Klasownia.Api.Teaching;
using Klasownia.Api.Teaching.Transfer;

namespace Klasownia.Api;

/// <summary>Owns the workspace cipher for one operation. Scope labels are part of the stored format.</summary>
internal sealed class RowProtector(Guid workspaceId, AesGcm cipher) : IDisposable
{
    internal Cells ForClass(Guid rowId) => new(cipher, $"Row.v1:{workspaceId:D}:class:{rowId:D}");
    internal Cells ForPupil(Guid classId, Guid rowId) =>
        new(cipher, $"Row.v1:{workspaceId:D}:class-pupil:{classId:D}:{rowId:D}");

    // Stable labels and immutable key parts only. A team slot or list position can change.
    internal Cells For(ITeachingRow row)
    {
        if (row.WorkspaceId != workspaceId)
        {
            throw new CryptographicException("Workspace mismatch.");
        }
        var key = row switch
        {
            TeachingLayout => "layout",
            Lesson r => $"lesson:{(int)r.Tool}:{r.RowId:D}",
            LessonParticipant r => $"participant:{(int)r.Tool}:{r.LessonId:D}:{r.RowId:D}",
            DrawState r => $"draw:{(int)r.Tool}:{r.LessonId:D}",
            Division r => $"division:{(int)r.Tool}:{r.LessonId:D}",
            Team r => $"team:{(int)r.Tool}:{r.LessonId:D}:{r.RowId:D}",
            TeamMember r => $"member:{(int)r.Tool}:{r.LessonId:D}:{r.TeamId:D}:{r.RowId:D}",
            TeamPin r => $"pin:{(int)r.Tool}:{r.LessonId:D}:{r.RowId:D}",
            Schedule r => $"schedule:{(int)r.Tool}:{r.LessonId:D}:{r.RowId:D}",
            GameMatch r => $"match:{(int)r.Tool}:{r.LessonId:D}:{r.ScheduleId:D}:{r.RowId:D}",
            TaskSet r => $"set:{r.RowId:D}",
            CabinetTask r => $"task:{r.SetId:D}:{r.RowId:D}",
            CabinetRound r => $"round:{r.SetId:D}:{r.RowId:D}",
            CabinetBox r => $"box:{r.SetId:D}:{r.RoundId:D}:{r.RowId:D}",
            TurnSession r => $"turns:{r.SetId:D}:{r.RoundId:D}",
            TurnParticipant r => $"turn-participant:{r.SetId:D}:{r.RoundId:D}:{r.RowId:D}",
            LessonTimer => "timer",
            _ => throw new InvalidOperationException(),
        };
        return new Cells(cipher, $"Row.v1:{workspaceId:D}:{key}");
    }

    public void Dispose() => cipher.Dispose();

    /// <summary>Each blob stores a 12-byte nonce, a 16-byte tag and encrypted UTF-16LE code units.</summary>
    internal readonly struct Cells(AesGcm key, string scope)
    {
        internal byte[]? Optional(string field, string? value) => value is null ? null : Protect(field, value);
        internal string? Optional(string field, byte[]? blob) => blob is null ? null : Read(field, blob);
        internal byte[] Seal<T>(string field, T value) => Protect(field, JsonSerializer.Serialize(value, Save.Json));
        internal T Open<T>(string field, byte[] blob) => JsonSerializer.Deserialize<T>(Read(field, blob), Save.Json)
            ?? throw new CryptographicException("Missing protected value.");
        internal byte[]? Extras(Save.Extensible value, string field = "extensions") =>
            value.Extra is null ? null : Seal(field, value.Extra);
        internal Dictionary<string, JsonElement>? Extras(byte[]? blob, string field = "extensions") =>
            blob is null ? null : Open<Dictionary<string, JsonElement>>(field, blob);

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
