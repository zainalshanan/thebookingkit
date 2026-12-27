/**
 * Runs the compiled CLI as a user would: in a fresh project directory, against
 * a registry served from registry/ui/src.
 */
import { execFile } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { COMPONENT_REGISTRY } from "../registry.js";
import { listImports } from "../source.js";

const CLI_ROOT = join(import.meta.dirname, "../..");
const UI_SRC = join(CLI_ROOT, "../../registry/ui/src");
// Below the package so that `commander` resolves.
const BUILD_DIR = join(CLI_ROOT, "node_modules/.cache/bin-test");
const BIN = join(BUILD_DIR, "dist/bin.js");

let server: Server;
let registry: string;
/** Overrides for registry files, by path; null answers 404 */
let served: Record<string, string | null> = {};
let cwd: string;

function run(args: string[], env: Record<string, string> = {}) {
  const { DATABASE_URL: _ignored, ...inherited } = process.env;
  return new Promise<{ code: number; out: string }>((done) => {
    execFile(
      process.execPath,
      [BIN, ...args],
      { cwd, env: { ...inherited, ...env } },
      (error, stdout, stderr) =>
        done({ code: error ? Number(error.code) : 0, out: stdout + stderr }),
    );
  });
}

const add = (...args: string[]) => run(["add", ...args, "--registry", registry]);
const update = (...args: string[]) => run(["update", ...args, "--registry", registry]);
const file = (path: string) => join(cwd, path);
const read = (path: string) => readFileSync(file(path), "utf-8");
const write = (path: string, content: string) => {
  mkdirSync(dirname(file(path)), { recursive: true });
  writeFileSync(file(path), content);
};
const manifest = () => JSON.parse(read(".thebookingkit-manifest.json"));

beforeAll(async () => {
  rmSync(BUILD_DIR, { recursive: true, force: true });
  mkdirSync(BUILD_DIR, { recursive: true });
  cpSync(join(CLI_ROOT, "package.json"), join(BUILD_DIR, "package.json"));
  const tsc = join(
    dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
    "bin/tsc",
  );
  await new Promise<void>((done, fail) => {
    execFile(
      process.execPath,
      [tsc, "-p", CLI_ROOT, "--outDir", join(BUILD_DIR, "dist")],
      (error, stdout) => (error ? fail(new Error(stdout)) : done()),
    );
  });

  server = createServer((req, res) => {
    const path = req.url!.slice(1);
    const body =
      path in served ? served[path] : existsSync(join(UI_SRC, path)) ? readFileSync(join(UI_SRC, path)) : null;
    if (body === null) res.statusCode = 404;
    res.end(body ?? "not found");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  registry = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);

afterAll(() => {
  server?.close();
  rmSync(BUILD_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  served = {};
  cwd = mkdtempSync(join(tmpdir(), "tbk-cli-"));
  write("package.json", '{ "name": "shop" }');
  mkdirSync(file("src"));
});

afterEach(() => rmSync(cwd, { recursive: true, force: true }));

const DIR = "src/components/thebookingkit";

describe("add", () => {
  it("installs every component with imports that resolve in the project", async () => {
    const { code, out } = await add(...COMPONENT_REGISTRY.map((c) => c.name));
    expect(out).toContain(`Added ${DIR}/kiosk-calendar.css`);
    expect(code).toBe(0);

    const files = readdirSync(file(DIR), { recursive: true, encoding: "utf-8" }).filter((f) =>
      /\.tsx?$/.test(f),
    );
    expect(files.map((f) => f.replaceAll("\\", "/"))).toEqual(
      expect.arrayContaining([
        "utils/cn.ts",
        ...COMPONENT_REGISTRY.map((c) => c.sourcePath.replace("components/", "")),
      ]),
    );
    for (const name of files) {
      for (const specifier of listImports(read(`${DIR}/${name}`)).filter((s) => s.startsWith("."))) {
        expect(specifier, name).not.toMatch(/\.jsx?$/);
        const target = join(file(DIR), dirname(name), specifier);
        expect(["", ".ts", ".tsx"].some((ext) => existsSync(target + ext)), `${name}: ${specifier}`).toBe(true);
      }
    }
  });

  it("marks interactive components as client components, and only those", async () => {
    served["components/walk-in-toggle.tsx"] = 'import { useState } from "react";\nexport const t = () => useState(0);\n';
    served["components/seats-picker.tsx"] = "'use client';\nexport const s = () => <a onClick={f} />;\n";
    served["components/queue-ticket.tsx"] = "export const q = () => <p />;\n";
    await add("walk-in-toggle", "seats-picker", "queue-ticket");
    expect(read(`${DIR}/walk-in-toggle.tsx`)).toMatch(/^"use client";\n\nimport/);
    expect(read(`${DIR}/seats-picker.tsx`)).toMatch(/^'use client';\nexport/);
    expect(read(`${DIR}/queue-ticket.tsx`)).toMatch(/^export/);
  });

  it("records forward-slash paths in the manifest", async () => {
    await add("booking-management-view");
    expect(manifest().components["booking-status-badge"].installedPath).toBe(`${DIR}/booking-status-badge.tsx`);
    expect(manifest().components["utils/cn.ts"].sourcePath).toBe("utils/cn.ts");
  });

  it("lists quoted npm packages, skipping those already declared", async () => {
    write("package.json", '{ "dependencies": { "date-fns": "^3.0.0" } }');
    write("bun.lock", "");
    const { out } = await add("admin-schedule-view");
    expect(out).toContain('bun add @thebookingkit/core "react-big-calendar@^1.8.7"\n');
    expect(out).toContain('bun add -D "@types/react-big-calendar@^1.8.9"');
  });

  it("puts files at the root when the app directory is there", async () => {
    mkdirSync(file("app"));
    await add("seats-picker");
    expect(existsSync(file("components/thebookingkit/seats-picker.tsx"))).toBe(true);
  });

  it("uses componentsDir from thebookingkit.config.ts", async () => {
    write("thebookingkit.config.ts", 'const config = {\n  componentsDir: "ui/booking",\n};\n');
    await add("seats-picker");
    expect(existsSync(file("ui/booking/seats-picker.tsx"))).toBe(true);
  });

  it("does not overwrite a file it did not install, unless forced", async () => {
    write(`${DIR}/seats-picker.tsx`, "// mine\n");
    write(`${DIR}/utils/cn.ts`, "export const cn = () => '';\n");

    expect((await add("seats-picker")).out).toContain("already exists");
    expect(read(`${DIR}/seats-picker.tsx`)).toBe("// mine\n");

    await add("seats-picker", "--force");
    expect(read(`${DIR}/seats-picker.tsx`)).toContain("SeatsPicker");
    // --force covers the named component, not files it shares with others.
    expect(read(`${DIR}/utils/cn.ts`)).toContain("cn = () => ''");
  });

  it("keeps a customised dependency and links to it where it lives", async () => {
    await add("booking-status-badge", "--dir", "src/ui");
    write("src/ui/booking-status-badge.tsx", "export const BookingStatusBadge = 1;\n");
    const { out } = await add("booking-management-view");
    expect(out).toContain("Kept src/ui/booking-status-badge.tsx (locally modified)");
    expect(read(`${DIR}/booking-management-view.tsx`)).toContain('from "../../ui/booking-status-badge"');
  });

  it("writes nothing when any download fails", async () => {
    served["components/booking-status-badge.tsx"] = null;
    const { code, out } = await add("seats-picker", "booking-management-view");
    expect(code).toBe(1);
    expect(out).toContain("booking-status-badge");
    expect(existsSync(file(DIR))).toBe(false);
  });

  it("rejects an HTML page served with status 200", async () => {
    served["components/seats-picker.tsx"] = "<!doctype html><title>Sign in</title>";
    const { code, out } = await add("seats-picker");
    expect(code).toBe(1);
    expect(out).toContain("HTML page");
    expect(existsSync(file(`${DIR}/seats-picker.tsx`))).toBe(false);
  });

  it("refuses sources that import from outside the registry", async () => {
    served["components/seats-picker.tsx"] = 'import x from "../../../secret.js";\n';
    const { code, out } = await add("seats-picker");
    expect(code).toBe(1);
    expect(out).toContain("not in the registry");
  });

  it.each([
    [["nope"], "Unknown component"],
    [["seats-picker", "--dir", "../elsewhere"], "outside the current working directory"],
    [["seats-picker", "--registry", "http://example.com"], "only https"],
  ])("exits 1 for %j", async (args, message) => {
    const { code, out } = await run(["add", ...args]);
    expect(code).toBe(1);
    expect(out).toContain(message);
  });

  it("installs the components KioskShell is used with", async () => {
    await add("kiosk-shell");
    expect(existsSync(file(`${DIR}/kiosk-settings-panel.tsx`))).toBe(true);
    expect(existsSync(file(`${DIR}/kiosk-calendar.css`))).toBe(true);
  });

  it("--dry-run writes nothing", async () => {
    const { out } = await add("seats-picker", "--dry-run");
    expect(out).toContain(`Would write: ${DIR}/utils/cn.ts`);
    expect(readdirSync(cwd).sort()).toEqual(["package.json", "src"]);
    expect(readdirSync(file("src"))).toEqual([]);
  });
});

describe("update and diff", () => {
  it("updates clean files and leaves modified ones alone", async () => {
    await add("seats-picker", "walk-in-toggle");
    write(`${DIR}/seats-picker.tsx`, "// customised\n");
    served["components/walk-in-toggle.tsx"] = "export const WalkInToggle = 2;\n";
    served["components/seats-picker.tsx"] = "export const SeatsPicker = 2;\n";

    const { code, out } = await update();
    expect(code).toBe(0);
    expect(out).toContain("SKIP  seats-picker");
    expect(out).toContain(`Updated ${DIR}/walk-in-toggle.tsx`);
    expect(read(`${DIR}/seats-picker.tsx`)).toBe("// customised\n");

    await update("seats-picker", "--force");
    expect(read(`${DIR}/seats-picker.tsx`)).toContain("SeatsPicker = 2");
  });

  it("does not treat a CRLF checkout as a local modification", async () => {
    await add("seats-picker");
    const path = `${DIR}/seats-picker.tsx`;
    write(path, read(path).replace(/\r?\n/g, "\r\n"));
    expect((await run(["diff"])).out).toMatch(/CLEAN +seats-picker/);
  });

  it("repairs a component installed by 0.5.0, which did not fetch cn.ts", async () => {
    await add("seats-picker");
    const raw = readFileSync(join(UI_SRC, "components/seats-picker.tsx"), "utf-8");
    write(`${DIR}/seats-picker.tsx`, raw);
    rmSync(file(`${DIR}/utils`), { recursive: true });
    const { checksumOf } = await import("../manifest.js");
    const old = manifest();
    delete old.components["utils/cn.ts"];
    old.components["seats-picker"].checksum = checksumOf(raw);
    write(".thebookingkit-manifest.json", JSON.stringify(old));

    await update();
    expect(existsSync(file(`${DIR}/utils/cn.ts`))).toBe(true);
    expect(read(`${DIR}/seats-picker.tsx`)).toContain('from "./utils/cn"');
  });

  it("exits 1 when a download fails, after updating the rest", async () => {
    await add("seats-picker", "walk-in-toggle");
    served["components/seats-picker.tsx"] = null;
    served["components/walk-in-toggle.tsx"] = "export const WalkInToggle = 2;\n";
    const { code, out } = await update();
    expect(code).toBe(1);
    expect(out).toContain("could not be updated: seats-picker");
    expect(read(`${DIR}/walk-in-toggle.tsx`)).toContain("WalkInToggle = 2");
  });

  it("refuses a manifest path outside the project", async () => {
    await add("seats-picker");
    const edited = manifest();
    edited.components["seats-picker"].installedPath = "../escaped.tsx";
    write(".thebookingkit-manifest.json", JSON.stringify(edited));
    const { code, out } = await update("seats-picker", "--force");
    expect(code).toBe(1);
    expect(out).toContain("outside this project");
    expect(existsSync(join(cwd, "../escaped.tsx"))).toBe(false);
  });
});

describe("other commands", () => {
  it("init writes a config that needs no extra package", async () => {
    expect((await run(["init"])).code).toBe(0);
    expect(read("thebookingkit.config.ts")).not.toContain("import");
    expect(read(".gitignore")).toContain(".env.local");
  });

  it("doctor passes with a customised component", async () => {
    await run(["init"]);
    write("package.json", '{ "dependencies": { "@thebookingkit/core": "*" } }');
    await add("seats-picker");
    write(`${DIR}/seats-picker.tsx`, "// customised\n");
    const { code, out } = await run(["doctor"]);
    expect(out).toContain("INFO  seats-picker has local modifications");
    expect(code).toBe(0);
  });

  it("list rejects an unknown category", async () => {
    expect((await run(["list", "-c", "bogus"])).code).toBe(1);
  });
});

describe("migrate", () => {
  /** Install a stand-in for @thebookingkit/db with the given entry point. */
  const installDb = (source: string) => {
    write(
      "node_modules/@thebookingkit/db/package.json",
      '{ "type": "module", "exports": { ".": { "import": "./index.js" } } }',
    );
    write("node_modules/@thebookingkit/db/index.js", source);
  };

  it("fails when @thebookingkit/db is not installed", async () => {
    const { code, out } = await run(["migrate"]);
    expect(code).toBe(1);
    expect(out).toContain("npm install @thebookingkit/db");
  });

  it("fails without DATABASE_URL", async () => {
    installDb("export async function runCustomMigrations() {}");
    const { code, out } = await run(["migrate"]);
    expect(code).toBe(1);
    expect(out).toContain("DATABASE_URL is not set");
  });

  it("runs the project's migrations against the URL in .env.local", async () => {
    installDb("export async function runCustomMigrations(url) { console.log('ran', url); }");
    write(".env.local", 'DATABASE_URL="postgres://local/shop"\n');
    write(".env", "DATABASE_URL=postgres://other\n");
    const { code, out } = await run(["migrate"]);
    expect(out).toContain("ran postgres://local/shop");
    expect(code).toBe(0);
  });

  it("exits 1 with the next step when the tables are missing, even with a connection left open", async () => {
    installDb(
      `export async function runCustomMigrations() {
        setInterval(() => {}, 1000);
        throw Object.assign(new Error('relation "bookings" does not exist'), { code: "42P01" });
      }`,
    );
    const { code, out } = await run(["migrate"], { DATABASE_URL: "postgres://x" });
    expect(code).toBe(1);
    expect(out).toContain('relation "bookings" does not exist');
    expect(out).toContain("drizzle-kit push");
  });
});
