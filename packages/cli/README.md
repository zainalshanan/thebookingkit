# @thebookingkit/cli

CLI for scaffolding UI components and managing migrations in Booking Kit projects.

[![npm version](https://img.shields.io/npm/v/@thebookingkit/cli)](https://www.npmjs.com/package/@thebookingkit/cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue)](https://www.typescriptlang.org/)

Part of [The Booking Kit](https://docs.thebookingkit.dev) — The Headless Booking Primitive.

## Install

Run it from your project root with `npx`; there is nothing to install:

```bash
npx @thebookingkit/cli <command>
```

Or install it globally with `npm install -g @thebookingkit/cli`, which adds a `thebookingkit` command.

## Quick Start

```bash
# Create a config file, .env.local and a component manifest
npx @thebookingkit/cli init

# Add UI components (shadcn/ui convention: you own the source)
npx @thebookingkit/cli add booking-calendar time-slot-picker

# List all available components and hooks
npx @thebookingkit/cli list

# Show which components you have edited, and update the ones you have not
npx @thebookingkit/cli diff
npx @thebookingkit/cli update

# Check the setup
npx @thebookingkit/cli doctor
```

### Database

Create the tables with Drizzle first, then apply the SQL that Drizzle cannot express (extensions, exclusion constraints, triggers, functions):

```bash
npm install @thebookingkit/db drizzle-kit
npx drizzle-kit push --dialect postgresql \
  --schema node_modules/@thebookingkit/db/dist/schema/index.js --url "$DATABASE_URL"
npx @thebookingkit/cli migrate
```

If you already use Drizzle, re-export `@thebookingkit/db/schema` from your own schema instead. A push with only this schema offers to drop your other tables.

`migrate` runs the migrations of the `@thebookingkit/db` version installed in your project, and reads `DATABASE_URL` from the environment, `.env.local` or `.env`. It is safe to run again.

## Key Features

- **Component Registry**: 32 React components and 2 hooks
- **Dependency Resolution**: fetches every file a component imports, rewrites the imports for your project and prints the npm packages to install
- **Project Init**: generates `thebookingkit.config.ts` and an `.env.local` template
- **Manifest Tracking**: `add` and `update` never overwrite a file you edited or created unless you pass `--force`
- **Works in your layout**: uses `src/components/thebookingkit`, or `components/thebookingkit` when `app/` or `pages/` is at the root; change it with `componentsDir` in the config or `--dir`

## Documentation

[**Full Documentation**](https://docs.thebookingkit.dev/components/overview/)

## License

MIT
