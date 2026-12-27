# Contributing to The Booking Kit

First off, thank you for considering contributing! It's people like you that make open source such a great community.

## Development Workflow

This is a monorepo using **Turborepo** and **npm workspaces**. You need Node.js 22.12 or later.

1.  **Fork** the repository and clone it locally.
2.  **Install dependencies**:
    ```bash
    npm install
    ```
3.  **Build packages** (the type check and the tests read the build output):
    ```bash
    npm run build
    ```
4.  **Type check and run tests**:
    ```bash
    npm run typecheck
    npm test
    ```

## Changing UI Components

The CLI installs components from `apps/docs/public/registry/`, which is generated from `registry/ui/src/`. After you change a component, hook, or utility there, rebuild it and commit the result:

```bash
npm run registry:build
```

CI fails when the two differ. To run the same check yourself, use `npm run registry:build -- --check`.

## Adding Changesets

We use [Changesets](https://github.com/changesets/changesets) to manage versions and changelogs. 

If your PR includes changes that should be reflected in a new version (bug fixes, features, etc.), please add a changeset:

```bash
npx changeset
```

Follow the prompts to select the affected packages and describe the change. Commit the generated markdown file in the `.changeset` directory.

## Pull Request Process

1.  Create a new branch for your feature or fix.
2.  Ensure that the type check and all tests pass.
3.  Include a changeset if applicable.
4.  Submit a Pull Request.
5.  All PRs require approval from the maintainers before merging.

## Publishing Policy

To maintain the security and integrity of the project, **only the project owner (@zainalshanan) has permission to publish new versions** of the packages to the npm registry. 

Contributors should never attempt to publish packages directly. Versions are managed via Changesets and triggered exclusively by the maintainer after code is merged into the `main` branch.

## Code of Conduct

Please be respectful and professional in all interactions.

---

*The Booking Kit — The Headless Booking Primitive*
