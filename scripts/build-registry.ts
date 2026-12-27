#!/usr/bin/env npx tsx

/**
 * Registry Generator
 *
 * 1. Copies raw component/hook/util source files to apps/docs/public/registry/
 *    so the CLI can fetch them from https://docs.thebookingkit.dev/registry/components/<name>.tsx
 *
 * 2. Generates apps/docs/public/registry/index.json with metadata and inline source
 *    for documentation browsing.
 *
 * Usage:
 *   npx tsx scripts/build-registry.ts           Write the registry
 *   npx tsx scripts/build-registry.ts --check   Fail if the written registry is out of date
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix } from "node:path";
import { COMPONENT_REGISTRY } from "../packages/cli/src/registry.js";

const ROOT = join(import.meta.dirname, "..");
const REGISTRY_SRC = join(ROOT, "registry/ui/src");
const OUTPUT_DIR = join(ROOT, "apps/docs/public/registry");

/** Folders of registry/ui/src that are published */
const SOURCE_DIRS = ["components", "hooks", "utils"];

/** Read a text file with LF line endings, whatever the checkout uses. */
function readText(path: string): string {
  return readFileSync(path, "utf-8").replace(/\r\n/g, "\n");
}

/** Every published source file: path within the registry to content. */
function collectSources(): Map<string, string> {
  const files = new Map<string, string>();
  for (const dir of SOURCE_DIRS) {
    for (const name of readdirSync(join(REGISTRY_SRC, dir)).sort()) {
      if (/\.(tsx?|css)$/.test(name)) {
        files.set(posix.join(dir, name), readText(join(REGISTRY_SRC, dir, name)));
      }
    }
  }
  return files;
}

/** The index with metadata and inline source for every component. */
function buildIndex(sources: Map<string, string>): string {
  const components = COMPONENT_REGISTRY.map((entry) => {
    const content = sources.get(entry.sourcePath);
    if (content === undefined) {
      throw new Error(`${entry.name}: registry/ui/src/${entry.sourcePath} does not exist`);
    }
    const { sourcePath, ...metadata } = entry;
    const files = [
      {
        path: posix.basename(sourcePath),
        content,
        checksum: createHash("sha256").update(content).digest("hex"),
      },
    ];
    return { ...metadata, files };
  });

  const listed = new Set(COMPONENT_REGISTRY.map((c) => c.sourcePath));
  const unlisted = [...sources.keys()].filter((p) => /^(components|hooks)\/.*\.tsx?$/.test(p) && !listed.has(p));
  if (unlisted.length > 0) {
    throw new Error(`Missing from packages/cli/src/registry.ts: ${unlisted.join(", ")}`);
  }

  return JSON.stringify({ version: "1.0", components }, null, 2);
}

const output = collectSources();
const sourceCount = output.size;
output.set("index.json", buildIndex(output));

if (process.argv.includes("--check")) {
  const existing = existsSync(OUTPUT_DIR)
    ? readdirSync(OUTPUT_DIR, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile())
        .map((f) => join(f.parentPath, f.name))
    : [];
  const expected = new Map([...output].map(([path, content]) => [join(OUTPUT_DIR, path), content]));
  const stale = [
    ...[...expected].filter(([path, content]) => !existsSync(path) || readText(path) !== content).map(([path]) => path),
    ...existing.filter((path) => !expected.has(path)),
  ];
  if (stale.length > 0) {
    console.error(`apps/docs/public/registry is out of date:\n  ${stale.join("\n  ")}`);
    console.error("Run: npm run registry:build");
    process.exit(1);
  }
  console.log(`apps/docs/public/registry matches registry/ui/src (${sourceCount} source files)`);
} else {
  // Start clean, so a file removed from registry/ui is not served forever.
  rmSync(OUTPUT_DIR, { recursive: true, force: true });
  for (const [path, content] of output) {
    const target = join(OUTPUT_DIR, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  console.log(`Wrote ${sourceCount} source files and index.json (${COMPONENT_REGISTRY.length} entries) to ${OUTPUT_DIR}`);
}
