using Xunit;

// A full restore can hold a 100 MiB save alongside its encoded request and the populated database.
[assembly: CollectionBehavior(MaxParallelThreads = 2)]
