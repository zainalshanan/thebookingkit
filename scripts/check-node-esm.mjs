import { existsSync } from "node:fs";
import { join } from "node:path";

// Imports each published package's built entry under plain Node ESM (no
// bundler). Catches dependencies whose named exports only resolve inside a
// bundler — e.g. rrule's UMD main — before they ship. Run after `turbo build`.
const packages = ["core", "d1", "server", "db", "cli"];

let failed = false;
for (const name of packages) {
  const entry = new URL(`../packages/${name}/dist/index.js`, import.meta.url);
  try {
    const mod = await import(entry.href);
    // tsc does not copy SQL files, so a build step has to: without them
    // runCustomMigrations and `thebookingkit migrate` fail for npm users.
    for (const file of mod.CUSTOM_MIGRATION_FILES ?? []) {
      const path = join(mod.getCustomMigrationsDir(), file);
      if (!existsSync(path)) throw new Error(`${path} is missing from the build`);
    }
    console.log(`ok   @thebookingkit/${name} (${Object.keys(mod).length} exports)`);
  } catch (err) {
    failed = true;
    console.error(`FAIL @thebookingkit/${name}: ${err.message}`);
  }
}
process.exit(failed ? 1 : 0);
