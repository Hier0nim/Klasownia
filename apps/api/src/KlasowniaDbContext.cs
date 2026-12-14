using Microsoft.EntityFrameworkCore;

namespace Klasownia.Api;

internal sealed class KlasowniaDbContext(DbContextOptions<KlasowniaDbContext> options) : DbContext(options)
{
    public DbSet<Workspace> Workspaces => Set<Workspace>();
}
