namespace Klasownia.Api.Sync;

/// <summary>The command no longer matches the stored rows. Roll back the entire write.</summary>
internal sealed class RevisionConflict : Exception;
