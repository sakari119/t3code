import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Custom owns this optional column. Official builds own the numbered migration history.
export const ensurePeerLanCertificate = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`PRAGMA table_info(peer_environment_links)`;
  if (!columns.some((column) => column.name === "lan_certificate")) {
    yield* sql`ALTER TABLE peer_environment_links ADD COLUMN lan_certificate TEXT`;
  }
});
