# Contributing to TrueAlpha

Thanks for helping improve TrueAlpha. Keep contributions focused on reliable, local PNG inspection rather than expanding the project into an editor or hosted service.

## Setup

```bash
npm install
npm run fixtures
npm run dev
```

## Before opening a pull request

Run the full local verification set:

```bash
npm run lint
npm run format:check
npm run typecheck
npm run test
npm run test:e2e
npm run build
```

## Detection changes

- Put adjustable heuristic values in `src/core/thresholds.ts`.
- Add a focused unit test for every threshold or algorithm change.
- Treat solid-background and checkerboard findings as suspected results only.
- Include confidence and a concise reason for every suspected result.
- Test a valid counterexample so a detector does not become needlessly aggressive.

## Fixtures

Do not add third-party images with unclear rights. Extend `scripts/generate-fixtures.ts` and regenerate synthetic assets instead.

## Pull requests

Describe the user-visible behavior, privacy impact, tests run, and any known tradeoffs. Keep unrelated refactors out of feature changes.
