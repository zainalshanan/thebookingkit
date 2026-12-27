/**
 * Pure helpers for registry source files: where a file lives in the user's
 * project, which other registry files it imports, and how its imports are
 * rewritten so it compiles there.
 */

import { posix } from "node:path";

/** Characters allowed in a registry path: `dir/file.ext`, never `..` or absolute. */
const REGISTRY_PATH = /^[a-z]+(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/;

/**
 * Matches the specifier of static imports, re-exports, side-effect and dynamic
 * imports. The narrow character set keeps prose such as `from " className="` out.
 */
const IMPORT_SPECIFIER = /(\bfrom\s*|\bimport\s*\(?\s*)(["'])([@\w./-]+)\2/g;

/**
 * Whether a path is a plain relative path inside the registry
 * (e.g. `components/booking-calendar.tsx`).
 *
 * @param path - Path to check
 * @returns False for absolute paths, `..` segments and backslashes
 */
export function isSafeRegistryPath(path: string): boolean {
  return REGISTRY_PATH.test(path);
}

/**
 * Where a registry file is written, relative to the components directory.
 * Components sit at the top level; everything else keeps its folder
 * (`utils/cn.ts`, `hooks/use-provider.ts`).
 *
 * @param registryPath - Path within the registry
 * @returns Path relative to the components directory, with forward slashes
 */
export function localPathFor(registryPath: string): string {
  return registryPath.replace(/^components\//, "");
}

/**
 * The registry paths a relative import may refer to, most likely first.
 * Registry sources import TypeScript files with a `.js` extension, so
 * `./foo.js` can be `foo.tsx` or `foo.ts`.
 *
 * @param fromPath - Registry path of the importing file
 * @param specifier - Relative import specifier (e.g. `../utils/cn.js`)
 * @returns Candidate registry paths; empty when the import leaves the registry
 */
export function resolveRegistryImport(fromPath: string, specifier: string): string[] {
  const target = posix.join(posix.dirname(fromPath), specifier);
  if (!isSafeRegistryPath(target)) return [];

  const withoutJs = target.replace(/\.jsx?$/, "");
  if (withoutJs === target && posix.extname(target) !== "") return [target];

  const extensions = target.startsWith("components/") ? [".tsx", ".ts"] : [".ts", ".tsx"];
  return extensions.map((ext) => withoutJs + ext);
}

/**
 * List every import specifier in a source file.
 *
 * @param source - TypeScript/TSX source
 * @returns Unique specifiers in order of appearance
 */
export function listImports(source: string): string[] {
  return [...new Set([...source.matchAll(IMPORT_SPECIFIER)].map((m) => m[3]))];
}

/**
 * Rewrite the relative imports of a source file.
 *
 * @param source - TypeScript/TSX source
 * @param rewrite - Returns the new specifier, or undefined to leave it alone
 * @returns The rewritten source
 */
export function rewriteImports(
  source: string,
  rewrite: (specifier: string) => string | undefined,
): string {
  return source.replace(IMPORT_SPECIFIER, (match, keyword: string, quote: string, spec: string) => {
    const next = spec.startsWith(".") ? rewrite(spec) : undefined;
    return next === undefined ? match : `${keyword}${quote}${next}${quote}`;
  });
}

/**
 * Add a `"use client"` directive when a file has none. Every registry
 * component is interactive, and the Next.js App Router refuses to render
 * hooks or event handlers from a file without it. Other bundlers ignore it.
 *
 * @param source - TypeScript/TSX source
 * @returns Source that starts with the directive
 */
export function ensureUseClient(source: string): string {
  const code = source.replace(/^(\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)*/, "");
  return /^["']use client["']/.test(code) ? source : `"use client";\n\n${source}`;
}
