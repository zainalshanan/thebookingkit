/**
 * Fails when src/registry.ts drifts from the component sources in registry/ui.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COMPONENT_REGISTRY } from "../registry.js";
import { listImports, resolveRegistryImport } from "../source.js";

const UI_ROOT = join(import.meta.dirname, "../../../../registry/ui");
const UI_SRC = join(UI_ROOT, "src");
const uiPackage = JSON.parse(readFileSync(join(UI_ROOT, "package.json"), "utf-8")) as {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

/** Packages the CLI always lists, or that every React project already has */
const ASSUMED = new Set(["react", "react-dom", "@thebookingkit/core"]);

/** Dependencies that are used together with a component but not imported by it */
const COMPANIONS: Record<string, string[]> = {
  "kiosk-shell": ["kiosk-calendar", "kiosk-settings-panel"],
};

function importsOf(sourcePath: string) {
  const all = listImports(readFileSync(join(UI_SRC, sourcePath), "utf-8"));
  const files = all
    .filter((s) => s.startsWith("."))
    .map((s) => ({
      specifier: s,
      file: resolveRegistryImport(sourcePath, s).find((p) => existsSync(join(UI_SRC, p))),
    }));
  const packages = all
    .filter((s) => !s.startsWith("."))
    .map((s) => s.split("/").slice(0, s.startsWith("@") ? 2 : 1).join("/"))
    .filter((s) => !ASSUMED.has(s));
  return { files, packages: [...new Set(packages)] };
}

describe("registry.ts matches registry/ui/src", () => {
  it("lists every component and hook file, and no others", () => {
    const onDisk = ["components", "hooks"].flatMap((dir) =>
      readdirSync(join(UI_SRC, dir))
        .filter((f) => /\.tsx?$/.test(f))
        .map((f) => `${dir}/${f}`),
    );
    expect(COMPONENT_REGISTRY.map((c) => c.sourcePath).sort()).toEqual(onDisk.sort());
  });

  it.each(COMPONENT_REGISTRY.map((c) => [c.name, c] as const))("%s", (_name, entry) => {
    const { files, packages } = importsOf(entry.sourcePath);

    expect(files.filter((f) => !f.file).map((f) => f.specifier), "unresolved imports").toEqual([]);

    const siblings = files.flatMap(
      ({ file }) => COMPONENT_REGISTRY.find((c) => c.sourcePath === file)?.name ?? [],
    );
    siblings.push(...(COMPANIONS[entry.name] ?? []));
    expect([...entry.dependencies].sort(), "dependencies").toEqual(siblings.sort());

    const expected = Object.fromEntries(packages.map((p) => [p, uiPackage.dependencies[p]]));
    expect(entry.npmDependencies, "npmDependencies").toEqual(expected);

    const expectedDev = Object.fromEntries(
      packages
        .map((p) => `@types/${p}`)
        .filter((t) => t in uiPackage.devDependencies)
        .map((t) => [t, uiPackage.devDependencies[t]]),
    );
    expect(entry.npmDevDependencies ?? {}, "npmDevDependencies").toEqual(expectedDev);
  });
});
