/**
 * Unit tests for the custom migration runner, its packaging, and the
 * connection defaults. No database: postgres.js is mocked.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { is } from "drizzle-orm";
import * as schema from "../schema/index.js";
import { sslOptions } from "../ssl.js";

const pkgDir = fileURLToPath(new URL("../..", import.meta.url));
const migrationsDir = join(pkgDir, "src", "migrations");
const readMigration = (file: string) => readFileSync(join(migrationsDir, file), "utf8");
/** Drop line comments so assertions look at SQL only. */
const stripComments = (sql: string) => sql.replace(/--.*$/gm, "");

const pg = vi.hoisted(() => ({
  statements: [] as string[],
  events: [] as string[],
  options: undefined as Record<string, unknown> | undefined,
  respond: (_statement: string): unknown[] => [],
}));

vi.mock("postgres", () => ({
  default: (_url: string, options: Record<string, unknown>) => {
    pg.options = options;
    return {
      begin: async (fn: (tx: unknown) => Promise<unknown>) => {
        pg.events.push("begin");
        try {
          await fn({
            unsafe: async (statement: string) => {
              pg.statements.push(statement);
              return pg.respond(statement);
            },
          });
          pg.events.push("commit");
        } catch (err) {
          pg.events.push("rollback");
          throw err;
        }
      },
      end: async () => {
        pg.events.push("end");
      },
    };
  },
}));

const { runCustomMigrations, CUSTOM_MIGRATION_FILES, getCustomMigrationsDir } =
  await import("../migrate.js");

describe("runCustomMigrations", () => {
  const silent = { log: () => {} };

  beforeEach(() => {
    pg.statements = [];
    pg.events = [];
    pg.respond = () => [];
  });

  it("runs every migration on disk, in order, in one transaction", async () => {
    await runCustomMigrations("postgres://localhost/db", silent);

    expect(pg.events).toEqual(["begin", "commit", "end"]);
    const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
    expect([...CUSTOM_MIGRATION_FILES]).toEqual(files);
    const ran = pg.statements.filter((s) => files.some((f) => readMigration(f) === s));
    expect(ran).toEqual(files.map(readMigration));
  });

  it("takes the advisory lock before anything else", async () => {
    await runCustomMigrations("postgres://localhost/db", silent);
    expect(pg.statements[0]).toContain("pg_advisory_xact_lock");
  });

  it("locks every table it alters before running anything", async () => {
    await runCustomMigrations("postgres://localhost/db", silent);
    const locked = pg.statements[1]!;
    expect(locked).toContain("LOCK TABLE");
    const altered = CUSTOM_MIGRATION_FILES.flatMap((f) => [
      ...stripComments(readMigration(f)).matchAll(
        /(?:ALTER TABLE|CREATE INDEX IF NOT EXISTS \w+\s+ON|(?:INSERT|UPDATE|DELETE)(?: OR UPDATE)? ON) (?!CASCADE|SET)(\w+)/g,
      ),
    ]).map((m) => m[1]!);
    expect(altered).toContain("booking_events");
    // New in 0005, or only altered when it creates them
    const created = ["resource_availability_rules", "resource_availability_overrides"];
    for (const table of altered) if (!created.includes(table)) expect(locked).toContain(`'${table}'`);
  });

  it("tries again when live traffic holds the tables, and only then", async () => {
    let attempts = 0;
    pg.respond = (statement) => {
      if (statement.includes("LOCK TABLE") && ++attempts < 3) {
        throw Object.assign(new Error("lock timeout"), { code: "55P03" });
      }
      return [];
    };
    await runCustomMigrations("postgres://localhost/db", silent);
    expect(pg.events).toEqual(["begin", "rollback", "begin", "rollback", "begin", "commit", "end"]);
  });

  it("says so when it falls back to an unencrypted connection", async () => {
    const warnings = async (url: string, ssl: unknown) => {
      const lines: string[] = [];
      pg.respond = (statement) => (statement.includes("pg_stat_ssl") ? [{ ssl }] : []);
      await runCustomMigrations(url, { log: (line) => lines.push(line) });
      return lines.filter((line) => line.includes("not encrypted")).length;
    };
    expect(await warnings("postgres://db.example.com/app", false)).toBe(1);
    expect(await warnings("postgres://db.example.com/app", true)).toBe(0);
    expect(await warnings("postgres://db.example.com/app?sslmode=disable", false)).toBe(0);
    expect(await warnings("postgres://localhost/app", false)).toBe(0);
  });

  it("leaves SSL to the PGSSL environment variable unless told otherwise", async () => {
    vi.stubEnv("PGSSL", "require");
    try {
      await runCustomMigrations("postgres://localhost/db", silent);
      expect(pg.options).not.toHaveProperty("ssl");
      await runCustomMigrations("postgres://localhost/db", { ...silent, ssl: "verify-full" });
      expect(pg.options).toHaveProperty("ssl", "verify-full");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rolls back and closes the connection when a migration fails", async () => {
    pg.respond = (statement) => {
      if (statement === readMigration("0006_deposits.sql")) throw new Error("boom");
      return [];
    };
    await expect(runCustomMigrations("postgres://localhost/db", silent)).rejects.toThrow("boom");
    expect(pg.events).toEqual(["begin", "rollback", "end"]);
  });

  it("does not rebuild the exclusion constraints when they are already current", async () => {
    pg.respond = (statement) => (statement.includes("AS applied") ? [{ applied: true }] : []);
    await runCustomMigrations("postgres://localhost/db", silent);
    expect(pg.statements).not.toContain(readMigration("0007_reconcile_inactive_statuses.sql"));
    expect(pg.statements).toContain(readMigration("0008_integrity_constraints.sql"));
  });

  it("reports server warnings but not notices", async () => {
    const lines: string[] = [];
    await runCustomMigrations("postgres://localhost/db", { log: (line) => lines.push(line) });
    const onnotice = pg.options!.onnotice as (n: { severity: string; message: string }) => void;
    lines.length = 0;
    onnotice({ severity: "NOTICE", message: "already exists, skipping" });
    onnotice({ severity: "WARNING", message: "Skipped constraint" });
    expect(lines).toEqual(["  Warning: Skipped constraint"]);
  });

  it("migrations leave transaction control to the runner", () => {
    for (const file of CUSTOM_MIGRATION_FILES) {
      expect(stripComments(readMigration(file)), file).not.toMatch(
        /^\s*(BEGIN|START TRANSACTION|COMMIT|ROLLBACK)\s*;/im,
      );
    }
  });
});

describe("direct execution of migrate.ts", () => {
  const argv = process.argv[1];
  const url = process.env.DATABASE_URL;

  afterEach(() => {
    process.argv[1] = argv!;
    if (url === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = url;
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  it("runs the CLI only when it is the script Node was started with", async () => {
    delete process.env.DATABASE_URL;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    vi.resetModules();
    process.argv[1] = join(pkgDir, "src", "index.ts");
    await import("../migrate.js");
    expect(error).not.toHaveBeenCalled();

    vi.resetModules();
    process.argv[1] = join(pkgDir, "src", "migrate.ts");
    await import("../migrate.js");
    expect(error).toHaveBeenCalledWith("DATABASE_URL environment variable is required");
    expect(process.exitCode).toBe(1);
  });
});

describe("published package", () => {
  const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as {
    files: string[];
    scripts: Record<string, string>;
    exports: Record<string, unknown>;
    bin: Record<string, string>;
  };

  it("the build copies every SQL migration next to the compiled runner", () => {
    expect(pkg.scripts.build).toContain("scripts/copy-migrations.mjs");
    expect(pkg.files).toContain("dist");

    // Run the real script against a copy of the package layout.
    const root = mkdtempSync(join(tmpdir(), "thebookingkit db#"));
    try {
      mkdirSync(join(root, "scripts"));
      cpSync(join(pkgDir, "scripts", "copy-migrations.mjs"), join(root, "scripts", "copy.mjs"));
      cpSync(migrationsDir, join(root, "src", "migrations"), { recursive: true });
      execFileSync(process.execPath, [join(root, "scripts", "copy.mjs")]);
      expect(readdirSync(join(root, "dist", "migrations")).sort()).toEqual([
        ...CUSTOM_MIGRATION_FILES,
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("exposes the runner and the SQL files", () => {
    expect(pkg.exports["./migrate"]).toMatchObject({ default: "./dist/migrate.js" });
    expect(pkg.exports["./migrations/*.sql"]).toBe("./dist/migrations/*.sql");
    expect(Object.values(pkg.bin)).toEqual(["dist/migrate-cli.js"]);
    expect(getCustomMigrationsDir()).toBe(migrationsDir);
  });
});

describe("tables.ts and the SQL migrations agree", () => {
  const tables = (Object.values(schema) as unknown[])
    .filter((value): value is PgTable => is(value, PgTable))
    .map((table) => getTableConfig(table));
  const allSql = CUSTOM_MIGRATION_FILES.map((f) => stripComments(readMigration(f))).join("\n");

  it("declare the same CHECK constraints", () => {
    const declared = tables.flatMap((t) => t.checks.map((c) => c.name)).sort();
    const installed = [
      ...stripComments(readMigration("0008_integrity_constraints.sql")).matchAll(
        /\('\w+', '(\w+_chk)'/g,
      ),
    ].map((m) => m[1]);
    expect(declared).toEqual(installed.sort());
    expect(declared.length).toBeGreaterThan(0);
  });

  it("every index the migrations leave in place is declared", () => {
    const declared = new Set(tables.flatMap((t) => t.indexes.map((i) => i.config.name)));
    const dropped = new Set(
      [...allSql.matchAll(/DROP INDEX IF EXISTS (\w+)/g)].map((m) => m[1]),
    );
    const created = [...allSql.matchAll(/CREATE INDEX IF NOT EXISTS (\w+)/g)].map((m) => m[1]!);
    expect(created.length).toBeGreaterThan(0);
    expect(created.filter((name) => !dropped.has(name) && !declared.has(name))).toEqual([]);
  });

  it("the exclusion constraints free a slot for the same statuses as core", () => {
    const coreSource = readFileSync(
      join(pkgDir, "..", "core", "src", "slot-pipeline.ts"),
      "utf8",
    );
    const list = (text: string) => [...text.matchAll(/["'](\w+)["']/g)].map((m) => m[1]).sort();
    const core = list(coreSource.match(/INACTIVE_STATUSES = \[([^\]]*)\]/)![1]!);
    const predicates = [
      ...stripComments(readMigration("0007_reconcile_inactive_statuses.sql")).matchAll(
        /status NOT IN \(([^)]*)\)/g,
      ),
    ].map((m) => list(m[1]!));
    expect(core.length).toBeGreaterThan(0);
    expect(predicates).toEqual([core, core]);
  });
});

describe("sslOptions", () => {
  it.each([
    ["postgres://u:p@localhost:5432/db", { ssl: false }],
    ["postgres://u:p@127.0.0.1:5432/db", { ssl: false }],
    ["postgres://u:p@[::1]:5432/db", { ssl: false }],
    ["postgres://u:p@db.example.com/app", { ssl: "require" }],
    // "localhost" elsewhere in the URL must not switch encryption off.
    ["postgres://u:p@db.example.com/localhost_copy", { ssl: "require" }],
    ["postgres://localhost:p@db.example.com/app", { ssl: "require" }],
    ["postgres://u:p@localhost.example.com/app", { ssl: "require" }],
    ["postgres://u:p@a.example.com:5432,b.example.com:5432/app", { ssl: "require" }],
    // The connection string decides when it says something. No `ssl` key at
    // all: postgres.js would let even an undefined one override the URL.
    ["postgres://u:p@db.example.com/app?sslmode=verify-full", {}],
    ["postgres://u:p@postgres:5432/app?sslmode=disable", {}],
    ["postgres://u:p@db.example.com/app?a=1&sslrootcert=system", {}],
    // postgres.js ignores these, and would connect in the clear.
    ["postgres://u:p@db.example.com/app?sslrootcert=/etc/ca.pem", { ssl: "require" }],
    ["postgres://u:p@db.example.com/app?sslmode=", { ssl: "require" }],
    ["postgres://u:p@db.example.com/app?SSLMODE=require", { ssl: "require" }],
  ])("%s", (url, expected) => {
    expect(sslOptions(url, undefined, "require")).toStrictEqual(expected);
  });

  it("an explicit option always wins", () => {
    expect(sslOptions("postgres://localhost/db?sslmode=disable", true, "require")).toEqual({
      ssl: true,
    });
    expect(sslOptions("postgres://db.example.com/db", false, "require")).toEqual({ ssl: false });
  });
});
