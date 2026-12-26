#!/usr/bin/env node

/**
 * The Booking Kit CLI — add components, scaffold configs, run migrations.
 *
 * Usage:
 *   npx @thebookingkit/cli init           Scaffold thebookingkit.config.ts and .env.local
 *   npx @thebookingkit/cli add <name>     Add one or more components to your project
 *   npx @thebookingkit/cli list           List all available components
 *   npx @thebookingkit/cli diff           Show locally modified components
 *   npx @thebookingkit/cli update         Re-fetch components from the registry
 *   npx @thebookingkit/cli doctor         Health-check your Booking Kit setup
 *   npx @thebookingkit/cli migrate        Apply the @thebookingkit/db SQL migrations
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as readline from "node:readline";
import { Command } from "commander";
import {
  COMPONENT_REGISTRY,
  findComponent,
  listComponents,
  type ComponentRegistryEntry,
} from "./registry.js";
import {
  checksumOf,
  hasLocalModifications,
  getDefaultManifest,
  validateManifest,
  type BookingKitManifest,
} from "./manifest.js";
import { generateThebookingkitConfig, generateEnvTemplate } from "./config.js";
import { REGISTRY_BASE_URL, parseRegistryUrl } from "./fetch.js";
import { Installer, installedFile, type InstallResult } from "./installer.js";
import {
  CliError,
  defaultComponentsDir,
  detectPackageManager,
  importFromProject,
  installCommand,
  isInside,
  readDatabaseUrl,
  readPackageJson,
  sourceRoot,
} from "./project.js";

const __cliDir = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__cliDir, "../package.json"), "utf-8")) as { version: string; name: string };

const MANIFEST_FILE = ".thebookingkit-manifest.json";

/** Creates the tables without a drizzle.config.ts, which a new project does not have. */
const CREATE_TABLES_COMMAND =
  "npx drizzle-kit push --dialect postgresql --schema node_modules/@thebookingkit/db/dist/schema/index.js --url <DATABASE_URL>";

const program = new Command();

program
  .name("thebookingkit")
  .description("The Booking Kit CLI — The Headless Booking Primitive")
  .version(pkg.version);

// ---------------------------------------------------------------------------
// Spinner
// ---------------------------------------------------------------------------

/**
 * A lightweight terminal spinner backed by Node.js `readline`.
 * No external dependencies required.
 */
function createSpinner(label: string): { stop: (finalMsg?: string) => void } {
  if (!process.stdout.isTTY) {
    // Non-interactive environment — just print the label once.
    process.stdout.write(`${label}...\n`);
    return { stop: (msg?: string) => { if (msg) process.stdout.write(`${msg}\n`); } };
  }

  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let frame = 0;
  const interval = setInterval(() => {
    readline.cursorTo(process.stdout, 0);
    process.stdout.write(`${frames[frame % frames.length]} ${label}`);
    frame++;
  }, 80);

  return {
    stop(finalMsg?: string) {
      clearInterval(interval);
      readline.cursorTo(process.stdout, 0);
      readline.clearLine(process.stdout, 0);
      if (finalMsg) process.stdout.write(`${finalMsg}\n`);
    },
  };
}

// ---------------------------------------------------------------------------
// Manifest helpers
// ---------------------------------------------------------------------------

/**
 * Read and validate the manifest file.
 * Exits with a clear error message if the file is missing, unparseable, or
 * has an invalid schema.
 *
 * @param manifestPath - Absolute path to the manifest file
 * @returns A valid BookingKitManifest
 */
function readManifest(manifestPath: string): BookingKitManifest {
  if (!existsSync(manifestPath)) {
    return getDefaultManifest();
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(manifestPath, "utf-8"));
  } catch {
    console.error(
      `Failed to parse ${MANIFEST_FILE} — the file is not valid JSON.\n` +
      `Delete the file and re-run \`init\` to reset it.`,
    );
    process.exit(1);
  }
  const result = validateManifest(raw);
  if (!result.valid) {
    console.error(
      `${MANIFEST_FILE} has an invalid structure: ${result.error}\n` +
      `Delete the file and re-run \`init\` to reset it.`,
    );
    process.exit(1);
  }
  return result.manifest;
}

/**
 * Persist the manifest to disk, wrapped in a try/catch for permission errors.
 *
 * @param manifestPath - Absolute path to the manifest file
 * @param manifest - Manifest object to serialize
 */
function writeManifest(manifestPath: string, manifest: BookingKitManifest): void {
  try {
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  } catch (err) {
    console.error(
      `Failed to write ${MANIFEST_FILE}: ${err instanceof Error ? err.message : String(err)}\n` +
      `Check that you have write permission in this directory.`,
    );
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Resolve a components directory, refusing one outside the project. */
function resolveComponentsDir(cwd: string, dir: string): string {
  const path = resolve(cwd, dir);
  if (!isInside(cwd, path)) {
    throw new CliError(
      `Invalid components directory: "${dir}" resolves outside the current working directory.`,
    );
  }
  return path;
}

/** Warn when the command is probably being run from the wrong directory. */
function warnWithoutPackageJson(cwd: string): void {
  if (!readPackageJson(cwd)) {
    console.warn(`Warning: no package.json in ${cwd}. Run this from your project root.`);
  }
}

/**
 * Print the install command for every npm package the written files need and
 * the project does not declare yet.
 */
function reportPackages(cwd: string, results: InstallResult[]): void {
  const projectPkg = readPackageJson(cwd) as
    | { dependencies?: object; devDependencies?: object; peerDependencies?: object }
    | undefined;
  const declared = {
    ...projectPkg?.peerDependencies,
    ...projectPkg?.devDependencies,
    ...projectPkg?.dependencies,
  };

  const written = results.filter((r) => r.status !== "modified" && r.status !== "untracked");
  const imported = new Set(["@thebookingkit/core", ...written.flatMap((r) => r.packages)]);
  for (const name of ["react", "react-dom", "next"]) imported.delete(name);

  const ranges = Object.assign({}, ...COMPONENT_REGISTRY.map((c) => c.npmDependencies)) as Record<string, string>;
  const missing = [...imported]
    .filter((name) => !Object.hasOwn(declared, name))
    .map((name) => (ranges[name] ? `${name}@${ranges[name]}` : name));
  const missingDev = Object.entries(
    Object.assign({}, ...written.map((r) => findComponent(r.name)?.npmDevDependencies)) as Record<string, string>,
  )
    .filter(([name]) => !Object.hasOwn(declared, name))
    .map(([name, range]) => `${name}@${range}`);

  if (missing.length === 0 && missingDev.length === 0) return;
  const pm = detectPackageManager(cwd);
  console.log("\nInstall required dependencies:");
  if (missing.length > 0) console.log(`  ${installCommand(pm, missing)}`);
  if (missingDev.length > 0) console.log(`  ${installCommand(pm, missingDev, true)}`);
}

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------

program
  .command("init")
  .description("Scaffold thebookingkit.config.ts and .env.local in your project")
  .option("--auth <adapter>", "Auth adapter (nextauth, clerk, supabase, lucia)")
  .option("--jobs <adapter>", "Job adapter (inngest, trigger, bullmq, none)")
  .option("--email <adapter>", "Email adapter (resend, sendgrid, ses, none)")
  .action(async (options) => {
    warnWithoutPackageJson(resolve("."));

    // Determine whether we need interactive prompts.
    const isInteractive = !options.auth && !options.jobs && !options.email;

    let auth: string = options.auth ?? "nextauth";
    let jobs: string = options.jobs ?? "inngest";
    let email: string = options.email ?? "resend";

    if (isInteractive && process.stdin.isTTY) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      const question = (q: string): Promise<string> =>
        new Promise((resolve) => rl.question(q, resolve));

      console.log("The Booking Kit — interactive setup\n");

      const authInput = await question(
        "Auth adapter [nextauth, clerk, supabase, lucia] (default: nextauth): ",
      );
      if (authInput.trim()) auth = authInput.trim();

      const jobsInput = await question(
        "Job adapter [inngest, trigger, bullmq, none] (default: inngest): ",
      );
      if (jobsInput.trim()) jobs = jobsInput.trim();

      const emailInput = await question(
        "Email adapter [resend, sendgrid, ses, none] (default: resend): ",
      );
      if (emailInput.trim()) email = emailInput.trim();

      rl.close();
      console.log();
    }

    const configPath = resolve("thebookingkit.config.ts");
    const componentsDirName = defaultComponentsDir(resolve("."));
    if (existsSync(configPath)) {
      console.log("thebookingkit.config.ts already exists, skipping.");
    } else {
      let content: string;
      try {
        content = generateThebookingkitConfig({
          componentsDir: componentsDirName,
          typesOutput: `${sourceRoot(resolve("."))}types/thebookingkit.ts`,
          authAdapter: auth as Parameters<typeof generateThebookingkitConfig>[0]["authAdapter"],
          jobAdapter: jobs as Parameters<typeof generateThebookingkitConfig>[0]["jobAdapter"],
          emailAdapter: email as Parameters<typeof generateThebookingkitConfig>[0]["emailAdapter"],
        });
      } catch (err) {
        console.error(`Config generation failed: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      }
      try {
        writeFileSync(configPath, content);
      } catch (err) {
        console.error(
          `Failed to write thebookingkit.config.ts: ${err instanceof Error ? err.message : String(err)}\n` +
          `Check that you have write permission in this directory.`,
        );
        process.exit(1);
      }
      console.log("Created thebookingkit.config.ts");
    }

    const envPath = resolve(".env.local");
    if (existsSync(envPath)) {
      console.log(".env.local already exists, skipping.");
    } else {
      try {
        writeFileSync(envPath, generateEnvTemplate());
      } catch (err) {
        console.error(
          `Failed to write .env.local: ${err instanceof Error ? err.message : String(err)}\n` +
          `Check that you have write permission in this directory.`,
        );
        process.exit(1);
      }
      console.log("Created .env.local");
    }

    // Ensure .env.local is in .gitignore
    const gitignorePath = resolve(".gitignore");
    const envLocalEntry = ".env.local";
    if (existsSync(gitignorePath)) {
      const gitignoreContent = readFileSync(gitignorePath, "utf-8");
      const lines = gitignoreContent.split("\n").map((l) => l.trim());
      if (!lines.includes(envLocalEntry)) {
        try {
          const separator = gitignoreContent.endsWith("\n") ? "" : "\n";
          writeFileSync(gitignorePath, `${gitignoreContent}${separator}${envLocalEntry}\n`);
          console.log("Updated .gitignore to include .env.local");
        } catch (err) {
          console.warn(
            `Warning: could not update .gitignore: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    } else {
      try {
        writeFileSync(gitignorePath, `${envLocalEntry}\n`);
        console.log("Created .gitignore with .env.local");
      } catch (err) {
        console.warn(
          `Warning: could not create .gitignore: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const componentsDir = resolveComponentsDir(resolve("."), componentsDirName);
    if (!existsSync(componentsDir)) {
      try {
        mkdirSync(componentsDir, { recursive: true });
      } catch (err) {
        console.error(
          `Failed to create ${componentsDirName}/: ${err instanceof Error ? err.message : String(err)}\n` +
          `Check that you have write permission in this directory.`,
        );
        process.exit(1);
      }
      console.log(`Created ${componentsDirName}/`);
    }

    const manifestPath = resolve(MANIFEST_FILE);
    if (!existsSync(manifestPath)) {
      writeManifest(manifestPath, getDefaultManifest());
      console.log(`Created ${MANIFEST_FILE}`);
    }

    console.log("\nThe Booking Kit initialized! Next steps:");
    console.log("  1. Update .env.local with your database URL");
    console.log("  2. Run: npx @thebookingkit/cli add booking-calendar");
    const install = installCommand(detectPackageManager(resolve(".")), ["@thebookingkit/db", "drizzle-kit"]);
    console.log(`  3. Create the tables: ${install}, then\n     ${CREATE_TABLES_COMMAND}`);
    console.log("  4. Add constraints and triggers: npx @thebookingkit/cli migrate");
  });

// ---------------------------------------------------------------------------
// add <components...>
// ---------------------------------------------------------------------------

program
  .command("add")
  .argument("<components...>", "Component name(s) (e.g., booking-calendar time-slot-picker)")
  .description("Add one or more Booking Kit components to your project")
  .option("-d, --dir <path>", "Components directory (default: componentsDir from thebookingkit.config.ts)")
  .option("-f, --force", "Overwrite the named components even if they already exist or were modified", false)
  .option("--registry <url>", "Registry URL", REGISTRY_BASE_URL)
  .option("--dry-run", "Show what would be written without writing any files", false)
  .action(async (
    componentNames: string[],
    options: { dir?: string; force: boolean; registry: string; dryRun: boolean },
  ) => {
    const cwd = resolve(".");
    const registryUrl = parseRegistryUrl(options.registry);

    // Validate all requested component names before doing any work.
    const requested = componentNames.map((name) => {
      const component = findComponent(name);
      if (!component) {
        throw new CliError(
          `Unknown component: "${name}"\n` +
          "Run 'npx @thebookingkit/cli list' to see available components.",
        );
      }
      return component.sourcePath;
    });

    const manifestPath = resolve(MANIFEST_FILE);
    const manifest = readManifest(manifestPath);
    const dir = resolveComponentsDir(cwd, options.dir ?? defaultComponentsDir(cwd));
    warnWithoutPackageJson(cwd);

    const installer = new Installer({
      cwd,
      manifest,
      registryUrl,
      version: pkg.version,
      dryRun: options.dryRun,
    });
    const spinner = createSpinner(
      componentNames.length > 3
        ? `Fetching ${componentNames.length} components`
        : `Fetching ${componentNames.join(", ")}`,
    );
    try {
      await installer.install(requested, {
        dir,
        force: options.force,
        relocate: options.dir !== undefined,
        companions: true,
      });
    } finally {
      spinner.stop();
      if (!options.dryRun && installer.results.size > 0) writeManifest(manifestPath, manifest);
    }

    const results = [...installer.results.entries()];
    if (options.dryRun) console.log("[dry-run] The following files would be written:");
    for (const [path, { name, path: file, status }] of results) {
      if (status === "modified" || status === "untracked") {
        const reason = status === "modified" ? "locally modified" : `${file} already exists`;
        console.log(
          requested.includes(path)
            ? `Skipping ${name} (${reason}). Use --force to overwrite.`
            : `  Kept ${file} (${reason})`,
        );
      } else if (options.dryRun) {
        if (status !== "unchanged") console.log(`  [dry-run] Would write: ${file}`);
      } else {
        const verb = { added: "Added", updated: "Updated", unchanged: "Already up to date:" }[status];
        console.log(`  ${verb} ${file}`);
      }
    }

    if (options.dryRun) {
      console.log("[dry-run] No files were written.");
      return;
    }
    reportPackages(cwd, results.map(([, result]) => result));
  });

// ---------------------------------------------------------------------------
// list
// ---------------------------------------------------------------------------

program
  .command("list")
  .description("List all available Booking Kit components")
  .option("-c, --category <category>", "Filter by category")
  .option("--json", "Output registry as JSON", false)
  .action((options: { category?: string; json: boolean }) => {
    const categories = [...new Set(COMPONENT_REGISTRY.map((c) => c.category))];
    if (options.category && !categories.includes(options.category as ComponentRegistryEntry["category"])) {
      throw new CliError(
        `Unknown category "${options.category}". Available: ${categories.join(", ")}.`,
      );
    }
    const components = listComponents(options.category as ComponentRegistryEntry["category"] | undefined);

    if (options.json) {
      process.stdout.write(JSON.stringify(components, null, 2) + "\n");
      return;
    }

    // Group by category
    const grouped = new Map<string, typeof components>();
    for (const comp of components) {
      const list = grouped.get(comp.category) ?? [];
      list.push(comp);
      grouped.set(comp.category, list);
    }

    for (const [category, items] of grouped) {
      console.log(`\n${category.toUpperCase()}`);
      for (const comp of items) {
        const deps = comp.dependencies.length > 0
          ? ` (depends: ${comp.dependencies.join(", ")})`
          : "";
        console.log(`  ${comp.name.padEnd(28)} ${comp.description}${deps}`);
      }
    }

    console.log(`\n${components.length} components available`);
    console.log("Run 'npx @thebookingkit/cli add <name>' to add a component.");
  });

// ---------------------------------------------------------------------------
// diff
// ---------------------------------------------------------------------------

program
  .command("diff")
  .description("Show which installed components have been locally modified")
  .action(() => {
    const manifestPath = resolve(MANIFEST_FILE);
    const manifest = readManifest(manifestPath);
    const cwd = resolve(".");

    const entries = Object.values(manifest.components);
    if (entries.length === 0) {
      console.log("No components installed yet. Run 'npx @thebookingkit/cli add <name>' first.");
      return;
    }

    let modifiedCount = 0;
    let missingCount = 0;

    for (const entry of entries) {
      const absPath = installedFile(cwd, entry);

      if (!existsSync(absPath)) {
        console.log(`  MISSING   ${entry.name}  (expected at ${entry.installedPath})`);
        missingCount++;
        continue;
      }

      const currentChecksum = checksumOf(readFileSync(absPath, "utf-8"));
      if (hasLocalModifications(entry, currentChecksum)) {
        console.log(`  MODIFIED  ${entry.name}  (${entry.installedPath})`);
        modifiedCount++;
      } else {
        console.log(`  CLEAN     ${entry.name}`);
      }
    }

    console.log(
      `\n${entries.length} component(s) checked — ` +
      `${modifiedCount} modified, ${missingCount} missing.`,
    );
  });

// ---------------------------------------------------------------------------
// update
// ---------------------------------------------------------------------------

program
  .command("update")
  .argument("[components...]", "Component name(s) to update (defaults to all installed)")
  .description("Re-fetch component source from the registry")
  .option("-f, --force", "Overwrite even locally modified components", false)
  .option("--registry <url>", "Registry URL", REGISTRY_BASE_URL)
  .option("--dry-run", "Show what would be updated without writing files", false)
  .action(async (
    componentArgs: string[],
    options: { force: boolean; registry: string; dryRun: boolean },
  ) => {
    const cwd = resolve(".");
    const registryUrl = parseRegistryUrl(options.registry);
    const manifestPath = resolve(MANIFEST_FILE);
    const manifest = readManifest(manifestPath);

    const installedNames = Object.keys(manifest.components);
    for (const name of componentArgs) {
      if (!installedNames.includes(name)) {
        throw new CliError(
          `"${name}" is not installed. Run 'npx @thebookingkit/cli add ${name}' first.`,
        );
      }
    }
    if (installedNames.length === 0) {
      console.log("No components installed yet. Run 'npx @thebookingkit/cli add <name>' first.");
      return;
    }

    const installer = new Installer({
      cwd,
      manifest,
      registryUrl,
      version: pkg.version,
      dryRun: options.dryRun,
    });
    const targets = componentArgs.length > 0 ? componentArgs : installedNames;
    const failed: string[] = [];

    for (const name of targets) {
      const entry = manifest.components[name];
      const sourcePath = findComponent(name)?.sourcePath ?? entry.sourcePath;
      if (!sourcePath) {
        console.warn(`  WARN  "${name}" is in the manifest but not found in the registry. Skipping.`);
        continue;
      }
      try {
        const dir = dirname(installedFile(cwd, entry));
        await installer.install([sourcePath], { dir, force: options.force });
      } catch (err) {
        if (!(err instanceof CliError)) throw err;
        console.error(`Failed to update ${name}: ${err.message}`);
        failed.push(name);
      }
    }
    if (!options.dryRun) writeManifest(manifestPath, manifest);

    const results = [...installer.results.values()];
    for (const { name, path, status } of results) {
      if (status === "modified") {
        console.log(`  SKIP  ${name} — locally modified. Use --force to overwrite.`);
      } else if (status === "untracked") {
        console.log(`  Kept ${path} (already exists)`);
      } else if (status === "unchanged") {
        console.log(`  Already up to date: ${path}`);
      } else if (options.dryRun) {
        console.log(`  [dry-run] Would update: ${path}`);
      } else {
        console.log(`  ${status === "added" ? "Added" : "Updated"} ${path}`);
      }
    }

    if (options.dryRun) {
      console.log("[dry-run] No files were written.");
    } else {
      reportPackages(cwd, results);
    }
    if (failed.length > 0) {
      throw new CliError(`${failed.length} component(s) could not be updated: ${failed.join(", ")}`);
    }
  });

// ---------------------------------------------------------------------------
// doctor
// ---------------------------------------------------------------------------

program
  .command("doctor")
  .description("Health-check your Booking Kit setup")
  .action(() => {
    const cwd = resolve(".");
    let passed = 0;
    let failed = 0;

    function check(label: string, ok: boolean, hint?: string): void {
      if (ok) {
        console.log(`  PASS  ${label}`);
        passed++;
      } else {
        console.log(`  FAIL  ${label}${hint ? `\n        Hint: ${hint}` : ""}`);
        failed++;
      }
    }

    console.log("The Booking Kit — doctor\n");

    // 1. Config file present?
    check(
      "thebookingkit.config.ts exists",
      existsSync(resolve("thebookingkit.config.ts")),
      "Run 'npx @thebookingkit/cli init' to create it.",
    );

    // 2. @thebookingkit/core in package.json?
    const pkgJson = readPackageJson(cwd) as
      | { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
      | undefined;
    const hasCoreInstalled =
      "@thebookingkit/core" in (pkgJson?.dependencies ?? {}) ||
      "@thebookingkit/core" in (pkgJson?.devDependencies ?? {});
    check(
      "@thebookingkit/core is in package.json",
      hasCoreInstalled,
      `Run: ${installCommand(detectPackageManager(cwd), ["@thebookingkit/core"])}`,
    );

    // 3. Manifest and installed files.
    const manifestPath = resolve(MANIFEST_FILE);
    check(
      `${MANIFEST_FILE} exists`,
      existsSync(manifestPath),
      "Run 'npx @thebookingkit/cli init' to create it.",
    );

    if (existsSync(manifestPath)) {
      const manifest = readManifest(manifestPath);
      const entries = Object.values(manifest.components);

      if (entries.length === 0) {
        console.log("  INFO  No components installed yet.");
      }

      for (const entry of entries) {
        const absPath = installedFile(cwd, entry);

        const fileExists = existsSync(absPath);
        check(
          `${entry.name} file present (${entry.installedPath})`,
          fileExists,
          `Run 'npx @thebookingkit/cli add ${entry.name}' to reinstall.`,
        );

        if (fileExists) {
          const currentChecksum = checksumOf(readFileSync(absPath, "utf-8"));
          // Editing components is the point of owning them, so this never fails.
          if (hasLocalModifications(entry, currentChecksum)) {
            console.log(`  INFO  ${entry.name} has local modifications; 'update' skips it unless --force is passed.`);
          } else {
            check(`${entry.name} checksum clean`, true);
          }
        }
      }
    }

    console.log(`\n${passed} passed, ${failed} failed.`);
    if (failed > 0) process.exit(1);
  });

// ---------------------------------------------------------------------------
// migrate
// ---------------------------------------------------------------------------

program
  .command("migrate")
  .description("Apply the SQL migrations shipped with @thebookingkit/db (constraints, triggers, functions)")
  .action(async () => {
    const cwd = resolve(".");

    const db = await importFromProject(cwd, "@thebookingkit/db");
    if (!db) {
      throw new CliError(
        "@thebookingkit/db is not installed in this project.\n" +
        `Run: ${installCommand(detectPackageManager(cwd), ["@thebookingkit/db"])}`,
      );
    }
    if (typeof db.runCustomMigrations !== "function") {
      throw new CliError("The installed @thebookingkit/db does not export runCustomMigrations. Upgrade it.");
    }

    const databaseUrl = readDatabaseUrl(cwd);
    if (!databaseUrl) {
      throw new CliError("DATABASE_URL is not set. Add it to .env.local or the environment.");
    }

    try {
      await (db.runCustomMigrations as (databaseUrl: string) => Promise<void>)(databaseUrl);
    } catch (err) {
      console.error(`Migration failed: ${describeMigrationError(err)}`);
      // A connection left open by the failed run would keep the process alive.
      process.exit(1);
    }
  });

/** Explain a migration failure, with the next step for the common causes. */
function describeMigrationError(err: unknown): string {
  const { code, message } = err as { code?: string; message?: string };
  // A refused connection is an AggregateError with an empty message.
  const text = message || code || String(err);
  switch (code) {
    case "ENOENT":
      return `${text}\nThe installed @thebookingkit/db does not include its SQL migrations. Upgrade it to the latest version.`;
    case "42P01": // undefined_table
      return `${text}\nThe Booking Kit tables do not exist yet. Create them first, then run migrate again:\n  ${CREATE_TABLES_COMMAND}`;
    case "ECONNREFUSED":
    case "ENOTFOUND":
      return `${text}\nIs Postgres running, and is DATABASE_URL correct?`;
    default:
      return text;
  }
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

try {
  await program.parseAsync();
} catch (err) {
  // exitCode instead of exit(): exiting while fetch still closes its sockets
  // aborts the process on Windows.
  process.exitCode = 1;
  console.error(err instanceof CliError ? err.message : err);
}
