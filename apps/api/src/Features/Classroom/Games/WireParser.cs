using System.Diagnostics.CodeAnalysis;
using System.Text.Json;

namespace Klasownia.Api.Classroom;

/// <summary>Strict JSON element decoding shared by the classroom record values.</summary>
internal static class WireParser
{
    private const long MaxSafeInteger = 9_007_199_254_740_991;

    internal readonly record struct Property(string Name, JsonElement Value);

    [DoesNotReturn]
    internal static void Invalid(string message) => throw new InvalidEditException();

    internal static List<Property> Object(JsonElement value, string label)
    {
        if (value.ValueKind != JsonValueKind.Object)
        {
            Invalid($"{label} must be an object.");
        }
        var properties = new List<Property>();
        var names = new HashSet<string>(StringComparer.Ordinal);
        foreach (var property in value.EnumerateObject())
        {
            if (!names.Add(property.Name))
            {
                Invalid($"{label} repeats field \"{property.Name}\".");
            }
            if (property.Name is "__proto__" or "prototype" or "constructor")
            {
                Invalid($"{label} has an unsafe field name.");
            }
            properties.Add(new Property(property.Name, property.Value));
        }
        return properties;
    }

    internal static Dictionary<string, JsonElement> Closed(
        JsonElement value, string label, params string[] allowed)
    {
        var properties = Object(value, label);
        var result = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        foreach (var property in properties)
        {
            if (!allowed.Contains(property.Name, StringComparer.Ordinal))
            {
                Invalid($"{label} has unknown field \"{property.Name}\".");
            }
            result.Add(property.Name, property.Value);
        }
        return result;
    }

    internal static JsonElement Required(
        IReadOnlyDictionary<string, JsonElement> properties, string name, string label)
    {
        if (!properties.TryGetValue(name, out var value))
        {
            Invalid($"{label} is missing required field \"{name}\".");
        }
        return value;
    }

    internal static string String(JsonElement value, string label)
    {
        if (value.ValueKind != JsonValueKind.String)
        {
            Invalid($"{label} must be a string.");
        }
        return value.GetString() ?? throw new InvalidEditException();
    }

    internal static bool Boolean(JsonElement value, string label) => value.ValueKind switch
    {
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        _ => throw new InvalidEditException(),
    };

    internal static long SafeInteger(JsonElement value, string label, long min = 0,
        long max = MaxSafeInteger)
    {
        if (value.ValueKind != JsonValueKind.Number)
        {
            Invalid($"{label} must be an integer between {min} and {max}.");
        }
        double number = double.NaN;
        try
        {
            number = value.GetDouble();
        }
        catch (FormatException)
        {
            Invalid($"{label} must be an integer between {min} and {max}.");
        }
        catch (OverflowException)
        {
            Invalid($"{label} must be an integer between {min} and {max}.");
        }
        if (!double.IsFinite(number) || Math.Truncate(number) != number ||
            number < min || number > max)
        {
            Invalid($"{label} must be an integer between {min} and {max}.");
        }
        return (long)number;
    }

    internal static string UiId(JsonElement value, string label)
    {
        var text = String(value, label);
        if (text.Length is 0 or > 128)
        {
            Invalid($"{label} must be a non-empty string of at most 128 characters.");
        }
        return text;
    }

    internal static string Uuid(string value, string label) =>
        Guid.TryParseExact(value, "D", out var id) && id.ToString("D") == value ? value :
            throw new InvalidEditException();

    internal static string Uuid(JsonElement value, string label) => Uuid(String(value, label), label);

    internal static Dictionary<string, JsonElement>? Extras(
        IReadOnlyList<Property> properties, IReadOnlyCollection<string> known, string label)
    {
        Dictionary<string, JsonElement>? extras = null;
        foreach (var property in properties)
        {
            if (known.Contains(property.Name, StringComparer.Ordinal))
            {
                continue;
            }
            ValidateExtra(property.Value, $"{label}.{property.Name}");
            extras ??= new Dictionary<string, JsonElement>(StringComparer.Ordinal);
            extras.Add(property.Name, property.Value);
        }
        return extras;
    }

    internal static void ValidateExtra(JsonElement value, string label, int depth = 0)
    {
        if (depth >= 32)
        {
            Invalid($"{label} is nested too deeply.");
        }
        switch (value.ValueKind)
        {
            case JsonValueKind.Object:
                var names = new HashSet<string>(StringComparer.Ordinal);
                foreach (var property in value.EnumerateObject())
                {
                    if (!names.Add(property.Name) ||
                        property.Name is "__proto__" or "prototype" or "constructor")
                    {
                        Invalid($"{label} has an invalid object field.");
                    }
                    ValidateExtra(property.Value, $"{label}.{property.Name}", depth + 1);
                }
                break;
            case JsonValueKind.Array:
                foreach (var item in value.EnumerateArray())
                {
                    ValidateExtra(item, label, depth + 1);
                }
                break;
            case JsonValueKind.String:
                if (value.GetString() is null)
                {
                    Invalid($"{label} must be a valid string.");
                }
                break;
            case JsonValueKind.Number:
                if (!value.TryGetDouble(out var number) || !double.IsFinite(number))
                {
                    Invalid($"{label} must contain only finite numbers.");
                }
                if (Math.Truncate(number) == number && Math.Abs(number) > MaxSafeInteger)
                {
                    Invalid($"{label} contains an integer outside the exact range.");
                }
                break;
            case JsonValueKind.Null:
            case JsonValueKind.True:
            case JsonValueKind.False:
                break;
            default:
                Invalid($"{label} is not a JSON value.");
                break;
        }
    }

    internal static bool JsonEquals(JsonElement left, JsonElement right)
    {
        if (left.ValueKind != right.ValueKind)
        {
            return false;
        }
        switch (left.ValueKind)
        {
            case JsonValueKind.Object:
                var leftProperties = left.EnumerateObject().ToDictionary(p => p.Name, p => p.Value,
                    StringComparer.Ordinal);
                var rightProperties = right.EnumerateObject().ToDictionary(p => p.Name, p => p.Value,
                    StringComparer.Ordinal);
                return leftProperties.Count == rightProperties.Count && leftProperties.All(pair =>
                    rightProperties.TryGetValue(pair.Key, out var other) && JsonEquals(pair.Value, other));
            case JsonValueKind.Array:
                var leftItems = left.EnumerateArray().ToArray();
                var rightItems = right.EnumerateArray().ToArray();
                return leftItems.Length == rightItems.Length &&
                    leftItems.Zip(rightItems).All(pair => JsonEquals(pair.First, pair.Second));
            case JsonValueKind.String:
                return left.GetString() == right.GetString();
            case JsonValueKind.Number:
                return left.GetRawText() == right.GetRawText() ||
                    (left.TryGetDouble(out var leftNumber) &&
                        right.TryGetDouble(out var rightNumber) && leftNumber == rightNumber);
            case JsonValueKind.True:
            case JsonValueKind.False:
            case JsonValueKind.Null:
                return true;
            default:
                return false;
        }
    }
}
