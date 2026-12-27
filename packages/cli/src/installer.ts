/**
 * Installs registry files into a project: follows the imports of each file,
 * rewrites them for the project's layout, and protects local modifications.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative, resolve, sep } from "node:path";
import { NotInRegistryError, fetchRegistryFile } from "./fetch.js";
import {
  checksumOf,
  createManifestEntry,
  hasLocalModifications,
  type BookingKitManifest,
  type ManifestEntry,
} from "./manifest.js";
import { CliError, isInside, toProjectPath } from "./project.js";
import { COMPONENT_REGISTRY, findComponent } from "./registry.js";
import {
  ensureUseClient,
  listImports,
  localPathFor,
  resolveRegistryImport,
  rewriteImports,
} from "./source.js";

/** React hooks or event handlers, which need a client component in Next.js. */
const NEEDS_CLIENT = /\buse[A-Z]\w*\s*[(<]|\son[A-Z]\w*=\{/;

/** What happened to one file */
export interface InstallResult {
  /** Manifest key: component name, or registry path for a shared file */
  name: string;
  /** Path within the project, with forward slashes */
  path: string;
  /** `modified` and `untracked` files were left as they are */
  status: "added" | "updated" | "unchanged" | "modified" | "untracked";
  /** npm packages the file imports */
  packages: string[];
}

/** Options for {@link Installer} */
export interface InstallerOptions {
  /** Project root */
  cwd: string;
  /** Manifest to read and update; the caller persists it */
  manifest: BookingKitManifest;
  /** Registry base URL */
  registryUrl: string;
  /** CLI version recorded in the manifest */
  version: string;
  /** Report what would happen without writing */
  dryRun?: boolean;
}

/** Options for {@link Installer.install} */
export interface InstallOptions {
  /** Absolute components directory for files that are not installed yet */
  dir: string;
  /** Overwrite the requested files even when they have local changes */
  force?: boolean;
  /** Put requested files in `dir` even when they are installed elsewhere */
  relocate?: boolean;
  /**
   * Also install components the registry lists as dependencies without the
   * source importing them, such as the calendar that goes inside KioskShell.
   */
  companions?: boolean;
}

interface Target {
  dest: string;
  /** Set when the existing file must be left alone */
  keep?: "modified" | "untracked";
}

/**
 * Manifest key for a registry path: the component name when it is a
 * registered component, otherwise the path itself.
 *
 * @param registryPath - Path within the registry
 */
export function manifestKeyFor(registryPath: string): string {
  return COMPONENT_REGISTRY.find((c) => c.sourcePath === registryPath)?.name ?? registryPath;
}

/**
 * Absolute location of an installed file. Refuses a manifest entry that
 * points outside the project, since `update` writes to it.
 *
 * @param cwd - Project root
 * @param entry - Manifest entry
 */
export function installedFile(cwd: string, entry: ManifestEntry): string {
  const path = resolve(cwd, entry.installedPath);
  if (!isInside(cwd, path)) {
    throw new CliError(
      `The manifest entry "${entry.name}" points outside this project: ${entry.installedPath}`,
    );
  }
  return path;
}

/** Installs files into one project, fetching each registry file at most once. */
export class Installer {
  /** Results by registry path, across all calls to {@link install} */
  readonly results = new Map<string, InstallResult>();
  private readonly fetched = new Map<string, Promise<string>>();

  constructor(private readonly options: InstallerOptions) {}

  /**
   * Install files and everything they import. All sources are fetched before
   * anything is written, so a failed download leaves the project untouched.
   *
   * @param requested - Registry paths the user asked for
   * @param options - Target directory and overwrite behaviour
   */
  async install(requested: string[], options: InstallOptions): Promise<void> {
    const targets = new Map<string, Target>();
    const sources = new Map<string, string>();
    const imports = new Map<string, Map<string, string>>();

    const visit = async (path: string, importerDir: string): Promise<void> => {
      if (targets.has(path)) return;
      const isRequested = requested.includes(path);
      const dir = isRequested ? options.dir : importerDir;
      const target = this.locate(path, dir, isRequested, options);
      targets.set(path, target);
      if (target.keep) return;

      const source = await this.fetch(path);
      sources.set(path, source);
      if (!/\.tsx?$/.test(path)) return;

      // New dependencies go next to the file that needs them.
      const local = sep + normalize(localPathFor(path));
      const base = target.dest.endsWith(local)
        ? target.dest.slice(0, -local.length)
        : dirname(target.dest);
      const resolved = new Map<string, string>();
      imports.set(path, resolved);
      for (const specifier of listImports(source).filter((s) => s.startsWith("."))) {
        const dependency = await this.resolveImport(path, specifier, base);
        resolved.set(specifier, dependency);
        await visit(dependency, base);
      }

      if (!options.companions) return;
      const declared = COMPONENT_REGISTRY.find((c) => c.sourcePath === path)?.dependencies ?? [];
      for (const name of declared) {
        const companion = findComponent(name);
        if (companion) await visit(companion.sourcePath, base);
      }
    };

    // Warm the cache in parallel; failures surface in visit().
    await Promise.allSettled(
      requested
        .filter((path) => !this.locate(path, options.dir, true, options).keep)
        .map((path) => this.fetch(path)),
    );
    for (const path of requested) await visit(path, options.dir);

    for (const [path, target] of targets) {
      const source = sources.get(path);
      const links = imports.get(path);
      const content =
        source === undefined || !links
          ? source
          : this.transform(source, target.dest, (specifier) => {
              const dependency = links.get(specifier);
              return dependency && targets.get(dependency)?.dest;
            });
      this.write(path, target, content);
    }
  }

  /** Decide where a file goes and whether an existing one may be replaced. */
  private locate(
    path: string,
    dir: string,
    isRequested: boolean,
    { force, relocate }: InstallOptions,
  ): Target {
    const { cwd, manifest } = this.options;
    const key = manifestKeyFor(path);
    const entry = Object.hasOwn(manifest.components, key) ? manifest.components[key] : undefined;
    const trackedDest = entry && installedFile(cwd, entry);

    const dest =
      trackedDest && !(isRequested && relocate) && (isRequested || existsSync(trackedDest))
        ? trackedDest
        : join(dir, localPathFor(path));

    if (!existsSync(dest) || (isRequested && force)) return { dest };
    if (!entry || dest !== trackedDest) return { dest, keep: "untracked" };
    return hasLocalModifications(entry, checksumOf(readFileSync(dest, "utf-8")))
      ? { dest, keep: "modified" }
      : { dest };
  }

  /** Find the registry file a relative import refers to. */
  private async resolveImport(from: string, specifier: string, dir: string): Promise<string> {
    const candidates = resolveRegistryImport(from, specifier);
    for (const candidate of candidates) {
      if (this.locate(candidate, dir, false, { dir }).keep) return candidate;
      try {
        await this.fetch(candidate);
        return candidate;
      } catch (err) {
        if (!(err instanceof NotInRegistryError)) throw err;
      }
    }
    throw new CliError(`${from} imports "${specifier}", which is not in the registry.`);
  }

  private fetch(path: string): Promise<string> {
    let source = this.fetched.get(path);
    if (!source) {
      source = fetchRegistryFile(path, this.options.registryUrl);
      this.fetched.set(path, source);
    }
    return source;
  }

  /** Point relative imports at the installed files and mark client components. */
  private transform(
    source: string,
    dest: string,
    destOf: (specifier: string) => string | undefined,
  ): string {
    const rewritten = rewriteImports(source, (specifier) => {
      const target = destOf(specifier);
      if (!target) return undefined;
      // No extension: webpack does not map `./foo.js` to `./foo.tsx`.
      const path = relative(dirname(dest), target).split(sep).join("/").replace(/\.tsx?$/, "");
      return path.startsWith(".") ? path : `./${path}`;
    });
    return NEEDS_CLIENT.test(rewritten) ? ensureUseClient(rewritten) : rewritten;
  }

  private write(path: string, target: Target, content: string | undefined): void {
    // An earlier install() of this run already dealt with the file.
    const previous = this.results.get(path)?.status;
    if (previous && previous !== "modified" && previous !== "untracked") return;

    const { cwd, manifest, version, dryRun } = this.options;
    const name = manifestKeyFor(path);
    const projectPath = toProjectPath(cwd, target.dest);
    const packages = content === undefined ? [] : listImports(content).flatMap(packageName);
    const report = (status: InstallResult["status"]) =>
      this.results.set(path, { name, path: projectPath, status, packages });

    if (target.keep || content === undefined) {
      report(target.keep ?? "untracked");
      return;
    }

    const checksum = checksumOf(content);
    const exists = existsSync(target.dest);
    const unchanged = exists && checksumOf(readFileSync(target.dest, "utf-8")) === checksum;
    if (!dryRun) {
      if (!unchanged) {
        try {
          mkdirSync(dirname(target.dest), { recursive: true });
          writeFileSync(target.dest, content);
        } catch (err) {
          throw new CliError(
            `Failed to write ${projectPath}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      const entry = createManifestEntry(name, version, projectPath, checksum);
      if (name === path) entry.sourcePath = path;
      manifest.components[name] = entry;
    }
    report(unchanged ? "unchanged" : exists ? "updated" : "added");
  }
}

/** npm package of a bare import specifier, or nothing for relative and node: imports. */
function packageName(specifier: string): string[] {
  if (specifier.startsWith(".") || specifier.startsWith("node:")) return [];
  return [specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/")];
}
