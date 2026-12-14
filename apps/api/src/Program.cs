var builder = WebApplication.CreateBuilder(args);
builder.Services.AddHealthChecks();

var app = builder.Build();
app.MapHealthChecks("/api/health");
app.Run();

// Expose the entry point to WebApplicationFactory in the test project.
public partial class Program;
