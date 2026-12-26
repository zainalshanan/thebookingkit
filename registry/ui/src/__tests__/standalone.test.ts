import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const SRC = join(__dirname, "..");
const files = ["components", "hooks"].flatMap((dir) =>
  readdirSync(join(SRC, dir))
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => `${dir}/${f}`),
);
const { dependencies } = JSON.parse(readFileSync(join(SRC, "../package.json"), "utf-8"));

// Every file is copied into customers' apps on its own.
describe.each(files)("%s", (file) => {
  const source = readFileSync(join(SRC, file), "utf-8");

  it("imports only registry files and declared packages", () => {
    const specifiers = [...source.matchAll(/^(?:import|} from|export .* from)\s.*?["']([^"']+)["'];/gm)].map((m) => m[1]);
    for (const spec of specifiers) {
      if (spec.startsWith(".")) {
        expect(spec).toMatch(/^\.\/[\w-]+\.(js|css)$|^\.\.\/utils\/[\w-]+\.js$/);
      } else {
        const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
        expect(Object.keys(dependencies)).toContain(pkg);
      }
    }
  });

  it("declares \"use client\" when it needs the browser", () => {
    const interactive = /\buse(State|Effect|Ref|Callback|Memo|Form|Id)\(|\bon(Click|Change|Submit)=/.test(source);
    if (interactive) expect(source.startsWith('"use client";')).toBe(true);
  });
});
