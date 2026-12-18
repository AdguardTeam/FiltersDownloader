# AGENTS.md

## Table of Contents

- [Project Overview](#project-overview)
- [Technical Context](#technical-context)
- [Project Structure](#project-structure)
- [Build And Test Commands](#build-and-test-commands)
- [Contribution Instructions](#contribution-instructions)
- [Code Guidelines](#code-guidelines)
    - [Architecture](#architecture)
    - [Code Quality](#code-quality)
    - [Testing](#testing)
    - [Other](#other)

## Project Overview

`@adguard/filters-downloader` is a utility library that downloads filter
list source files by resolving preprocessor directives. It handles conditional
compilation (`!#if`/`!#else`/`!#endif`), file inclusion (`!#include`), checksum
validation (MD5), and differential (patch-based) filter updates. The library
ships dual builds for Node.js (CJS) and Browser (ESM) environments using a
platform-agnostic core with injected platform-specific file download wrappers.

## Technical Context

| Field                | Value                                                                                |
| -------------------- | ------------------------------------------------------------------------------------ |
| Language / Version   | TypeScript 5.3, targeting ESNext                                                     |
| Runtime              | Node.js — see [DEVELOPMENT.md], modern browsers                                      |
| Package Manager      | pnpm >=12.26.0 <13                                                                   |
| Bundler              | Rollup 4 with `@rollup/plugin-typescript`                                            |
| Primary Dependencies | `@adguard/diff-builder` (patches), `crypto-js`                                       |
| Testing              | Vitest 4.x + legacy QUnit suite                                                      |
| Linting              | ESLint 8 (airbnb-typescript + jsdoc plugin)                                          |
| Type Checking        | `tsc --noEmit` (strict mode)                                                         |
| Pre-commit Hooks     | Husky + lint-staged                                                                  |
| CI                   | GitHub Actions (ci, cleanup-merged-branch, mirror, prepare-release, publish-release) |
| Storage              | N/A                                                                                  |
| Project Type         | Library (single package, dual CJS/ESM output)                                        |
| Target Platform      | Node.js and Browser                                                                  |
| Performance Goals    | N/A                                                                                  |
| Scale / Scope        | Used as a dependency by AdGuard products                                             |

[DEVELOPMENT.md]: DEVELOPMENT.md#prerequisites

## Project Structure

```text
├── src/                              # Library source code
│   ├── index.ts                      # Node.js entry point (re-exports from creator)
│   ├── index.browser.ts              # Browser entry point (re-exports from creator)
│   ├── filters-downloader-creator.ts # Core logic: directive parsing, includes, conditions
│   ├── checksum.ts                   # MD5 checksum calculation and validation
│   ├── common/                       # Shared utilities
│   ├── helpers/                      # Error reporting with context (logger)
│   ├── node/                         # Node.js file-download wrapper (fetch + fs)
│   └── browser/                      # Browser file-download wrapper (fetch + XHR fallback)
├── test/                             # Vitest test suite
│   ├── *.test.ts
│   ├── browser/                      # Browser file-download wrapper tests
│   ├── server/                       # Express test server for integration tests
│   └── fixtures/                     # Test fixture filter files and patches
├── _qunit_tests_/                    # Legacy QUnit test suite
├── .github/                          # CI/CD workflows (ci, cleanup-merged-branch,
│                                     # mirror, prepare-release, publish-release)
├── Dockerfile                        # Multi-stage CI build (adguard/node-ssh:22.23--1)
├── package.json
├── pnpm-workspace.yaml               # pnpm 12 workspace settings and build-script allowlist
├── pnpm-lock.yaml                    # Locked dependency tree
├── tsconfig.json                     # TypeScript config (includes all sources)
├── tsconfig.build.json               # TypeScript config for production build
├── rollup.config.ts                  # Dual-target Rollup build (Node CJS + Browser ESM)
├── vitest.config.ts                  # Vitest config (node env, include/exclude)
└── .eslintrc.js                      # ESLint config (airbnb-typescript + jsdoc)
```

## Build And Test Commands

| Command          | Description                                      |
| ---------------- | ------------------------------------------------ |
| `pnpm install`   | Install dependencies                             |
| `pnpm build`     | Build Node.js (CJS) and Browser (ESM) to `dist/` |
| `pnpm test`      | Run QUnit tests + Vitest tests                   |
| `pnpm lint`      | Run ESLint, TypeScript check, and Markdown lint  |
| `pnpm watch`     | Build in watch mode                              |
| `pnpm tgz`       | Pack tarball for local testing                   |

To run only Vitest tests:

```bash
pnpx vitest run
```

To run a single Vitest test file:

```bash
pnpx vitest run test/checksum.test.ts
```

## Contribution Instructions

After completing any code change, verify correctness by following these steps:

1. **Run the linter, type checker, and markdown linter.** Execute `pnpm lint`. Fix all errors
   before proceeding.

2. **Run the full test suite.** Execute `pnpm test`. All tests must pass.

3. **Update or add tests.** If you changed or added functionality, add or update
   corresponding tests in `test/`. Every new public function or changed
   behavior must have test coverage.

4. **Build the project.** Execute `pnpm build` and verify it completes
   without errors. The library ships compiled output — confirm the build
   succeeds after your changes.

5. **Follow Code Guidelines.** Verify your code adheres to every rule in the
   Code Guidelines section below.

6. **Update the CHANGELOG.** If the change is user-facing, add an entry to
   `CHANGELOG.md`. Start the entry with its subject, not with the category
   verb: under `### Fixed`, write `- The Node.js build ...`, not
   `- Fixed the Node.js build ...`.

7. **Write the entry for users.** One or two sentences about what changes for
   them, about as long as the neighboring entries, one bullet per user-visible
   effect. Do not narrate the old behavior or what did not change, and leave out
   internal mechanics and follow-up tickets. When an example needs a domain, use
   `example.com` or `example.org`.

8. **Keep the KnowledgeBase in sync.** The `!#include` section of
   `docs/general/ad-filtering/create-own-filters.md` in
   `AdguardTeam/KnowledgeBase` describes the behavior of this library. If a
   change affects filter directives or their resolution, update the matching
   KnowledgeBase article in the same change.

9. **Check real-world usage before you call a finding a real problem.** When a
   review finding or an issue depends on a filter-list shape, search the filter
   sources and metadata in `AdguardTeam/FiltersRegistry` and
   `AdguardTeam/HostlistsRegistry` for that shape. Record the paths and counts
   in the review comment or issue. If no real filter list uses the shape, call the
   finding theoretical, not a real filter-list problem.

## Code Guidelines

### Architecture

- **Factory pattern with dependency injection.** The core logic lives in
  `FiltersDownloaderCreator`, a factory function that accepts a platform-specific
  `FileDownloadWrapper`. Node.js and browser entry points each provide their own
  wrapper. New platform support follows the same pattern: create a wrapper and
  a new entry point.
- **Keep the core platform-agnostic.** Do not import Node.js builtins (e.g.,
  `fs`, `path`) or browser APIs directly in `filters-downloader-creator.ts`.
  Platform-specific behavior belongs in the wrapper modules.
- **Dual build output.** Node.js build is CJS (`dist/index.js`); browser build
  is ESM (`dist/index.browser.js`). Both are configured in `rollup.config.ts`.

### Code Quality

General code style guidelines are available via link:
<https://github.com/AdguardTeam/CodeGuidelines/blob/master/JavaScript/Javascript.md>.

- **TypeScript strict mode.** The project uses `"strict": true`. Do not use
  `any` — provide explicit types.
- All other style rules (indentation, line length, explicit return types, JSDoc,
  Airbnb conventions, unused variables) are enforced by `.eslintrc.js`. Run
  `pnpm lint` to check.

### Testing

- **Vitest for new tests.** Write new tests in the `test/` directory using
  Vitest (`describe`/`it`/`expect` from `vitest`). Do not add new QUnit
  tests.
- **Integration test server.** The Vitest suite starts an Express server
  (`test/server/index.ts`) to serve fixture files. Use it for tests that
  require HTTP downloads.
- **Test fixtures.** Place filter files and patches in `test/fixtures/`.
  Organize by scenario in numbered subdirectories.

### Other

- **Imports do not use file extensions.** ESLint enforces
  `import/extensions` with `ts: 'never'`.
- **Error messages include context.** Use the logger helpers
  (`throwError`, `mergeErrorDetails`) to report errors with surrounding
  filter lines for debuggability.
- **Validate Markdown after editing.** When editing any `.md` file, run
  `pnpm lint:md` to verify the syntax is correct.
