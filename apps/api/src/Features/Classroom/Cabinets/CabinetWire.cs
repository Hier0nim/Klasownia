using System.Buffers.Binary;
using System.Text;
using System.Text.Json;

namespace Klasownia.Api.Classroom;

internal static class CabinetScopes
{
    internal const string Timer = "timer";

    internal static string Cabinet(string cabinetId) =>
        "cabinet:" + Hex(cabinetId);

    internal static string Task(string cabinetId, string taskId) =>
        Cabinet(cabinetId) + ":task:" + Hex(taskId);

    internal static string Session(string cabinetId) =>
        Cabinet(cabinetId) + ":session";

    internal static string SessionEntry(string cabinetId, Guid rowId) =>
        Session(cabinetId) + ":entry:" + rowId.ToString("N");

    internal static string SessionStudent(string cabinetId, Guid rowId) =>
        Session(cabinetId) + ":student:" + rowId.ToString("N");

    /// <summary>Hex UTF-16LE keeps arbitrary wire IDs ASCII and unambiguous, including lone surrogates.</summary>
    private static string Hex(string value)
    {
        var bytes = new byte[checked(value.Length * 2)];
        for (var i = 0; i < value.Length; i++)
        {
            BinaryPrimitives.WriteUInt16LittleEndian(bytes.AsSpan(i * 2), value[i]);
        }
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }
}

internal static class CabinetWire
{
    private const int DrawnKind = 0;
    private const int QueueKind = 1;
    private const int ServedKind = 2;
    private const int StudentsList = 0;
    private const int RosterList = 1;
    private const int GuestsList = 2;

    internal static JsonElement BuildCabinet(CabinetRecordRow row,
        IReadOnlyList<CabinetTaskRow> tasks,
        CabinetRoundRow? round,
        IReadOnlyList<CabinetBoxRow> boxes,
        CabinetSessionRow? session,
        IReadOnlyList<CabinetSessionEntryRow> entries,
        IReadOnlyList<CabinetSessionStudentRow> students,
        RowProtector protector)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            WriteCabinet(writer, row, tasks, round, boxes, session, entries, students, protector);
        }
        using var document = JsonDocument.Parse(stream.ToArray());
        return document.RootElement.Clone();
    }

    internal static JsonElement BuildTimer(CabinetTimerRow row)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            writer.WriteString("status", row.Status);
            writer.WritePropertyName("settings");
            writer.WriteStartObject();
            writer.WriteString("mode", row.Mode);
            writer.WriteNumber("workMs", row.WorkMs);
            writer.WriteNumber("restMs", row.RestMs);
            writer.WriteNumber("count", row.Count);
            writer.WriteBoolean("sound", row.Sound);
            writer.WriteEndObject();
            if (row.Status is "running" or "paused")
            {
                writer.WriteString("phase", row.Phase);
                writer.WriteNumber("round", row.Round!.Value);
                if (row.Status == "running")
                {
                    writer.WriteNumber("deadlineMs", row.DeadlineMs!.Value);
                }
                else
                {
                    writer.WriteNumber("remainingMs", row.RemainingMs!.Value);
                }
            }
            writer.WriteEndObject();
        }
        using var document = JsonDocument.Parse(stream.ToArray());
        return document.RootElement.Clone();
    }

    private static void WriteCabinet(Utf8JsonWriter writer, CabinetRecordRow row,
        IReadOnlyList<CabinetTaskRow> tasks,
        CabinetRoundRow? round,
        IReadOnlyList<CabinetBoxRow> boxes,
        CabinetSessionRow? session,
        IReadOnlyList<CabinetSessionEntryRow> entries,
        IReadOnlyList<CabinetSessionStudentRow> students,
        RowProtector protector)
    {
        writer.WriteStartObject();
        writer.WritePropertyName("machine");
        writer.WriteStartObject();
        writer.WriteString("id", row.CabinetId);
        writer.WriteString("name", protector.For(CabinetScopes.Cabinet(row.CabinetId)).Read("name", row.NameCipher));
        writer.WriteNumber("color", row.Color);
        if (row.Demo is { } demo)
        {
            writer.WriteBoolean("demo", demo);
        }
        writer.WritePropertyName("tasks");
        writer.WriteStartArray();
        foreach (var task in tasks)
        {
            var cells = protector.For(CabinetScopes.Task(row.CabinetId, task.TaskId));
            writer.WriteStartObject();
            writer.WriteString("id", task.TaskId);
            writer.WriteString("title", cells.Read("title", task.TitleCipher));
            writer.WriteString("url", cells.Read("url", task.UrlCipher));
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
        writer.WritePropertyName("round");
        if (round is null)
        {
            writer.WriteNullValue();
        }
        else
        {
            writer.WriteStartObject();
            writer.WriteNumber("number", round.Number);
            writer.WritePropertyName("boxes");
            writer.WriteStartArray();
            foreach (var box in boxes)
            {
                writer.WriteStartObject();
                writer.WriteString("id", box.BoxId);
                writer.WriteString("taskId", box.TaskId);
                writer.WriteBoolean("opened", box.Opened);
                writer.WriteEndObject();
            }
            writer.WriteEndArray();
            writer.WriteEndObject();
        }
        writer.WriteEndObject();
        if (session is not null)
        {
            writer.WritePropertyName("session");
            WriteSession(writer, row.CabinetId, session, entries, students, protector);
        }
        writer.WriteEndObject();
    }

    private static void WriteSession(Utf8JsonWriter writer, string cabinetId, CabinetSessionRow session,
        IReadOnlyList<CabinetSessionEntryRow> entries,
        IReadOnlyList<CabinetSessionStudentRow> students,
        RowProtector protector)
    {
        var cells = protector.For(CabinetScopes.Session(cabinetId));
        writer.WriteStartObject();
        writer.WriteString("mode", session.Mode);
        WriteEntryList(writer, "drawn", entries, DrawnKind, cabinetId, protector);
        WriteEntryList(writer, "queue", entries, QueueKind, cabinetId, protector);
        writer.WriteString("current", cells.Read("current", session.CurrentCipher));
        WriteEntryList(writer, "served", entries, ServedKind, cabinetId, protector);
        writer.WriteString("roundId", session.RoundId);
        writer.WriteString("rosterKey", cells.Read("rosterKey", session.RosterKeyCipher));
        if (session.RosterLabelCipher is not null)
        {
            writer.WriteString("rosterLabel", cells.Read("rosterLabel", session.RosterLabelCipher));
        }
        WriteStudentList(writer, "students", students, StudentsList, cabinetId, protector);
        if (session.HasRoster)
        {
            WriteStudentList(writer, "roster", students, RosterList, cabinetId, protector);
        }
        if (session.HasGuests)
        {
            WriteStudentList(writer, "guests", students, GuestsList, cabinetId, protector);
        }
        if (session.ExtrasCipher is not null)
        {
            WriteExtras(writer, cells.Read("extras", session.ExtrasCipher));
        }
        writer.WriteEndObject();
    }

    private static void WriteEntryList(Utf8JsonWriter writer, string name,
        IReadOnlyList<CabinetSessionEntryRow> entries, int kind, string cabinetId,
        RowProtector protector)
    {
        writer.WritePropertyName(name);
        writer.WriteStartArray();
        foreach (var entry in entries.Where(item => item.Kind == kind))
        {
            writer.WriteStringValue(protector.For(CabinetScopes.SessionEntry(cabinetId, entry.RowId))
                .Read("value", entry.ValueCipher));
        }
        writer.WriteEndArray();
    }

    private static void WriteStudentList(Utf8JsonWriter writer, string name,
        IReadOnlyList<CabinetSessionStudentRow> students, int listKind, string cabinetId,
        RowProtector protector)
    {
        writer.WritePropertyName(name);
        writer.WriteStartArray();
        foreach (var student in students.Where(item => item.ListKind == listKind))
        {
            var cells = protector.For(CabinetScopes.SessionStudent(cabinetId, student.RowId));
            writer.WriteStartObject();
            writer.WriteString("id", cells.Read("id", student.IdCipher));
            writer.WriteString("name", cells.Read("name", student.NameCipher));
            if (student.Label is { } label)
            {
                writer.WriteNumber("label", label);
            }
            if (student.Temporary is { } temporary)
            {
                writer.WriteBoolean("temporary", temporary);
            }
            if (student.Absent is { } absent)
            {
                writer.WriteBoolean("absent", absent);
            }
            if (student.ExtrasCipher is not null)
            {
                WriteExtras(writer, cells.Read("extras", student.ExtrasCipher));
            }
            writer.WriteEndObject();
        }
        writer.WriteEndArray();
    }

    private static void WriteExtras(Utf8JsonWriter writer, string json)
    {
        using var document = JsonDocument.Parse(json);
        foreach (var property in document.RootElement.EnumerateObject())
        {
            writer.WritePropertyName(property.Name);
            property.Value.WriteTo(writer);
        }
    }
}
