# Custom patches on `custom-0.1.15`

This branch uses the stable upstream tag `v0.1.15` from `pingdotgg/t3code`, plus the usage features below.
It preserves the upstream database migrations. The history service creates its own tables without a migration number.
The previous `custom` branch remains available for reference.

Native Windows builds omit the prepared bytecode cache to keep the packaged file count within the upstream limit.
The runtime creates its own cache after launch.

## Usage limit history

The web and mobile graphs use the same forecast and reset calculations.

### Resolving rebase conflicts

- **No migration on purpose.** The history table is created by `UsageLimitHistory` itself with
  `CREATE TABLE IF NOT EXISTS`. Never move it into `persistence/Migrations`: the migrator skips
  every id up to the highest recorded one and refuses histories that would skip upstream schema,
  so a custom migration id would break the database after the next upstream migration.
- **Lists that `satisfies Record<WsRpcMethod, …>`** (`RpcAuthorization.ts`, `RpcInstrumentation.ts`)
  and `WS_METHODS`, `WsRpcGroup`, `ws.ts` handlers: keep both sides; ours is one line next to
  `serverGetUsageSummary`.
- **`server.ts`**: ours wraps `layerRuntimeCoreDependencies` as
  `UsageLimitHistory.layer.pipe(Layer.provideMerge(layerRuntimeCoreDependencies), …)`. If upstream
  renames that layer, apply the same wrapping to whatever provides `ProviderRegistry` and SQL.
- Keep existing translations when you merge the catalogs. Run `vp run i18n:check` after the merge.

### Checks for this feature

```sh
cd packages/shared && vp test run src/usageLimitHistory.test.ts
cd apps/server && vp test run src/usage/usageLimitLogBackfill.test.ts src/persistence/Migrations.test.ts src/ws.test.ts
vp run i18n:check
```

Typecheck `packages/contracts`, `packages/shared`, `packages/client-runtime`, `apps/server`,
`apps/web`, `apps/mobile` with `vp run typecheck` in each.

### Behavior notes

- Readings come from the provider registry on every change, plus a 15-minute heartbeat, and are
  kept 90 days in `statev2.sqlite` (`provider_usage_limit_samples`). The first start with an
  empty table seeds history from `logs/provider/events*.log` (Claude and Codex only).
- Providers that report no limits (Pi, Kiro) and usage hubs (cliproxy/http sources) have no
  history yet.
- Clients connected to an upstream server (no `server.getUsageLimitHistory`) show no panels.
