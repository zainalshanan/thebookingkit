/**
 * Helpers that inspect the user's project: paths, package manager,
 * environment and installed Booking Kit packages.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

/** Supported package managers */
export type PackageManager = "pnpm" | "yarn" | "bun" | "npm";

/** An error whose message is meant for the user; printed without a stack trace. */
export class CliError extends Error {}

/**
 * Whether `target` is `root` or somewhere below it.
 *
 * @param root - Absolute directory
 * @param target - Absolute path to test
 */
export function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * Path relative to `root` with forward slashes, so a manifest written on
 * Windows works on every platform.
 *
 * @param root - Absolute directory
 * @param target - Absolute path below `root`
 */
export function toProjectPath(root: string, target: string): string {
  return relative(root, target).split(sep).join("/");
}

/** Read and parse a project's package.json, or undefined when absent or invalid. */
export function readPackageJson(cwd: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(cwd, "package.json"), "utf-8"));
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Detect the package manager from the nearest lockfile or `packageManager`
 * field, looking in parent directories up to the repository root so that
 * workspace packages are recognised.
 *
 * @param cwd - Project root directory
 * @returns The package manager name (npm when nothing is found)
 */
export function detectPackageManager(cwd: string): PackageManager {
  const lockfiles: Array<[string, PackageManager]> = [
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["bun.lock", "bun"],
    ["bun.lockb", "bun"],
    ["package-lock.json", "npm"],
  ];
  for (let dir = cwd; ; dir = dirname(dir)) {
    const found = lockfiles.find(([file]) => existsSync(join(dir, file)));
    if (found) return found[1];

    const declared = String(readPackageJson(dir)?.packageManager ?? "").split("@")[0];
    if (declared === "pnpm" || declared === "yarn" || declared === "bun" || declared === "npm") {
      return declared;
    }
    if (existsSync(join(dir, ".git")) || dirname(dir) === dir) return "npm";
  }
}

/**
 * The command that installs `packages` with the given package manager.
 * Specs are quoted: `^` is an escape character in cmd.exe and would be lost.
 *
 * @param pm - Package manager name
 * @param packages - Package specs (e.g. `date-fns@^4.4.0`)
 * @param dev - Install as dev dependencies
 */
export function installCommand(pm: PackageManager, packages: string[], dev = false): string {
  const base = pm === "npm" ? "npm install" : `${pm} add`;
  const quoted = packages.map((p) => (p.includes("^") ? `"${p}"` : p));
  return [base, ...(dev ? ["-D"] : []), ...quoted].join(" ");
}

/**
 * Directory that new components go to: `componentsDir` from
 * thebookingkit.config.ts when set, otherwise `components/thebookingkit`
 * below {@link sourceRoot}.
 *
 * @param cwd - Project root directory
 */
export function defaultComponentsDir(cwd: string): string {
  const configPath = join(cwd, "thebookingkit.config.ts");
  if (existsSync(configPath)) {
    const configured = readFileSync(configPath, "utf-8").match(
      /^\s*componentsDir\s*:\s*(["'`])(.+?)\1/m,
    );
    if (configured) return configured[2];
  }
  return `${sourceRoot(cwd)}components/thebookingkit`;
}

/**
 * `"src/"`, or `""` for a project that keeps its code at the root. Next.js
 * ignores `src/app` when a root `app` or `pages` exists, so those decide first.
 *
 * @param cwd - Project root directory
 */
export function sourceRoot(cwd: string): "src/" | "" {
  const has = (dir: string) => existsSync(join(cwd, dir));
  return has("app") || has("pages") || (has("components") && !has("src")) ? "" : "src/";
}

/**
 * Read DATABASE_URL the way Next.js does: the environment first, then
 * `.env.local`, then `.env`.
 *
 * @param cwd - Project root directory
 */
export function readDatabaseUrl(cwd: string): string | undefined {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const file of [".env.local", ".env"]) {
    const path = join(cwd, file);
    if (!existsSync(path)) continue;
    const url = parseEnv(readFileSync(path, "utf-8")).DATABASE_URL;
    if (url) return url;
  }
  return undefined;
}

/**
 * Import a package from the user's project rather than from next to the CLI,
 * which usually runs from the npx cache.
 *
 * @param cwd - Project root directory
 * @param name - Package name
 * @returns The module, or undefined when the package is not installed
 */
export async function importFromProject(
  cwd: string,
  name: string,
): Promise<Record<string, unknown> | undefined> {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const packageDir = join(dir, "node_modules", name);
    const manifest = readPackageJson(packageDir) as
      | { main?: string; exports?: { "."?: { import?: string } } }
      | undefined;
    if (manifest) {
      const entry = manifest.exports?.["."]?.import ?? manifest.main ?? "index.js";
      return (await import(pathToFileURL(resolve(packageDir, entry)).href)) as Record<string, unknown>;
    }
    if (dirname(dir) === dir) return undefined;
  }
}
