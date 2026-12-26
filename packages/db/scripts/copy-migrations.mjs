// tsc only emits TypeScript. Copy the custom SQL migrations next to the
// compiled runner, which reads them from there, so they ship with the package.
import { cpSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../src/migrations", import.meta.url));
const target = fileURLToPath(new URL("../dist/migrations", import.meta.url));

rmSync(target, { recursive: true, force: true });
cpSync(source, target, { recursive: true });
