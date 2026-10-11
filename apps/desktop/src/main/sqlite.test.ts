import { SqliteClient } from "@effect/sql-sqlite-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

describe("Effect SQLite layer", () => {
  it.effect("runs queries against an in-memory node:sqlite database", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ readonly value: number }>`SELECT 1 AS value`;
      expect(rows).toEqual([{ value: 1 }]);
    }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:" }))),
  );
});
