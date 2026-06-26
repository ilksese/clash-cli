# clash-cli — Clash subscription & mihomo proxy CLI

## Project
- Node.js CLI tool, ESM-only, bundled with **tsdown** → `dist/index.mjs`
- Entry: `src/index.ts` (commander, preAction mihomo check)
- Config storage: `~/.config/ryucode/clash-cli/` (override with `CLASH_CLI_HOME` env)
- Packaged as `@ryucode/clash-cli`, published to npm

## Commands
| Task | Command |
|---|---|
| Build | `npm run build` (tsdown → `dist/index.mjs`) |
| Dev run | `npm run dev` or `npx tsx src/index.ts` |
| Test | `npm test` (tsx --test 'src/**/*.test.ts') |
| Lint | `npm run lint` (eslint src/) |
| Format | `npm run format` (prettier --write 'src/**/*.ts') |

## Architecture
```
src/
├── index.ts              # CLI entry: commander, preAction mihomo check
├── lib/
│   ├── paths.ts          # ~/.config/ryucode/clash-cli/ path constants, ensureDir
│   ├── config-store.ts   # Config CRUD (JSON file + YAML downloads via fetch)
│   └── mihomo.ts         # check/start/stop mihomo process, REST API helpers, getProxyPorts
└── commands/
    ├── check-nodes.ts    # check-nodes — test latency of all proxy nodes
    ├── config.ts         # config list | add <url> | delete <id> | use <name|id>
    ├── doctor.ts         # doctor — diagnose environment (skips mihomo preAction)
    ├── env.ts            # env init [--source github|jsdelivr]; env proxy — export proxy env vars
    ├── mode.ts           # mode [rule|global|direct] — switch (interactive if no arg)
    ├── proxy.ts          # proxy start [name|id] | stop | status
    ├── switch.ts         # fzf proxy node selector → mihomo API switch
    └── test.ts           # test [add <domain>] — proxy delay test
```

## Conventions
- **TypeScript strict**, Node16 moduleResolution, target ES2022 (tsdown bundles for node18)
- **node:test** runner with `tsx --test`; test files co-located as `*.test.ts`
- Tests use `/tmp` via `CLASH_CLI_HOME` env var; dynamic `await import()` after setting it
- `node:test` mocks: use `mock.method(globalThis, 'fetch', …)`; `mock.restoreAll()` in afterEach/after
- node built-in modules imported with `node:` prefix
- `.js` extension in relative imports (Node16 ESM convention)
- No `node:child_process` execSync mocking — non-configurable property; test positive paths only
- **Every new feature must have test coverage** — command-level tests (`*.test.ts` in commands/) for CLI interaction, unit tests for lib functions. No feature is complete without passing tests.

## Notes
- `dist/index.mjs` is tracked in git (`.gitignore` only has `**/node_modules/**`)
- mihomo must be in PATH for any command to work (preAction hook, except `doctor`)
- `switch` command requires `fzf` installed separately