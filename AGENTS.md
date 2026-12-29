# Repository Guidelines

## Project Structure

This is a small TypeScript example project. The repository currently keeps its examples at the root: `hello-world.ts` is a minimal Node.js example, and `open-ai-tools.ts` demonstrates an OpenAI chat completion with local function tools. `package.json` and `package-lock.json` define dependencies, while `tsconfig.json` configures strict TypeScript compilation. There are no dedicated test or asset directories yet; add them if the project grows rather than mixing unrelated files into the examples.

## Setup and Development

- `npm install` installs the locked dependencies.
- `npx tsx hello-world.ts` runs the basic example.
- `OPENAI_API_KEY=... npx tsx open-ai-tools.ts` runs the tool-calling example; alternatively copy `.env.example` to `.env` and provide a real key (the example itself reads environment variables through the OpenAI client).
- `npx tsc --noEmit` type-checks the TypeScript sources when TypeScript is available in the environment. The repository does not currently define build or test scripts.

Never commit `.env` or real API keys. Keep `.env.example` limited to placeholder values.

## Code Style and Naming

Use TypeScript with the strict settings in `tsconfig.json`, ES2022-compatible syntax, and two-space indentation. Prefer descriptive `camelCase` names for variables and functions, `PascalCase` for types and interfaces, and lowercase kebab-case filenames such as `open-ai-tools.ts`. Keep example behavior small and self-contained, validate external/tool arguments, and handle asynchronous failures at the program entry point.

## Testing

No test framework or test suite is configured. For changes, run the relevant example with `npx tsx <file>.ts` and type-check with `npx tsc --noEmit` when the compiler is installed. If adding tests, place them in a `tests/` directory and use filenames ending in `.test.ts`; document the test command and add the necessary scripts and dependencies to `package.json`.

## Commits and Pull Requests

The available Git history contains only an initial commit, so no established commit convention can be inferred. Use short, imperative commit subjects (for example, `Add timezone validation`). Pull requests should explain the example or behavior changed, note relevant verification commands and results, and link an issue when one exists. Include sample output or screenshots only when they clarify a user-visible change.
