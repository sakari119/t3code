# Custom patches on `custom-0.1.15`

This branch uses the stable upstream tag `v0.1.15` from `pingdotgg/t3code`, plus the usage features below.
It preserves the upstream database migrations. The history service creates its own tables without a migration number.
The previous `custom` branch remains available for reference.

Native Windows builds omit the prepared bytecode cache to keep the packaged file count within the upstream limit.
The runtime creates its own cache after launch.

Translation catalogs conflict on almost every rebase. Resolve them by taking the upstream file and
re-appending our keys (the English values are listed under "Resolving rebase conflicts").

## Usage-limit history (A7)

Android-battery-style history for every provider's subscription limits: level over the day with
a projected run-out, daily usage against last week's average, and hourly usage.

| Commit                                        | Touches                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `custom: record provider usage-limit history` | `packages/contracts/src/usageLimitHistory.ts` (new), `contracts/src/{index,rpc}.ts`, `apps/server/src/usage/{UsageLimitHistory,usageLimitLogBackfill}.ts` (new), `server.ts`, `ws.ts`, `ws.test.ts`, `auth/RpcAuthorization.ts`, `observability/RpcInstrumentation.ts`, `apps/web/src/rpc/requestLatencyState.ts`, `packages/client-runtime/src/state/server.ts`, `packages/shared/src/usageLimitHistory.ts` (new), `packages/shared/package.json` |
| `custom: web usage-limit history panels`      | `apps/web/src/components/usage/UsageLimitHistory.tsx` (new), `UsagePage.tsx`, web i18n catalogs (8 appended keys)                                                                                                                                                                                                                                                                                                                                  |
| `custom: mobile usage-limit history panels`   | `apps/mobile/src/features/usage/UsageLimitHistory.tsx` (new), `UsageRouteScreen.tsx`, mobile i18n catalogs (8 appended keys)                                                                                                                                                                                                                                                                                                                       |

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
- **i18n catalogs**: never take a regenerated catalog in a conflict. Take upstream's file and
  re-append our 8 keys, then run `vp run i18n:check`. Their English values: "Limit level",
  "Daily usage", "Hourly usage", "At your usual pace, this limit runs out around {time}.",
  "At your usual pace, about {percent} used when it resets {time}.", "At your usual pace, about
  {percent} used in a day.", "Average: {percent}", "Last week's average: {percent}". Other locales
  use the English text until translated.
- **Usage pages**: ours mounts one component after `UsageLimitsSection` (web `UsagePage.tsx`,
  mobile `UsageRouteScreen.tsx`). Re-add it wherever upstream moves that section.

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
