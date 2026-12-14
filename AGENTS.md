# Lockin

Lockin is a local-first Electron desktop app for Pokémon Nuzlocke and Soul Link runs, paired with a lightweight Cloudflare Worker + Durable Object sync backend (`apps/sync-worker`).

## Core principles

1. **Low-friction gameplay.** Routine events (encounters, catches, faints, links) record automatically; players stay in charge by correcting results inline afterward. Never gate normal play behind confirmation popups.
2. **Performance without compromise.** Lockin runs alongside an emulator (often in fast-forward/turbo mode, and sometimes two instances side-by-side). Avoid continuous repainting CSS animations (e.g., `animate-pulse` on steady-state indicators), throttle liveness IPC, and skip re-projecting or broadcasting unchanged state on idle heartbeats.
3. **Pure domain logic, thin adapters.** Keep factual tracking (`attempt_events`) strictly separate from pure rule projection (`projectAttemptState`, `projectSoulLinkRoom`) so corrections and multi-player Soul Link rules re-evaluate cleanly. RAM codecs, projectors, and Bag patching stay pure and unit-tested; emulator bridges and IPC handlers stay minimal and swappable.
4. **Measure twice, cut once.** Keep the smallest model that makes behavior unsurprising. Do not add speculative abstraction or machinery before a real constraint asks for it.

## Ways to hurt yourself

1. **Mutating live user data.** `%APPDATA%\@lockin\desktop\data` holds the developer's real SQLite database, ROMs, and attempt checkpoints. Never open it read-write, run migrations against it, or clean it up. Use temp directories, `LOCKIN_DATA_DIR`, or `--profile=<name>` for tests and dev runs.
2. **Unsafe live RAM writes.** Never write to emulator RAM without verifying both:
   - the game is safely in the overworld with no battle, sub-app (Bag/Party/PC), or active field task/script (shops, dialogues, save screens), and
   - optimistic concurrency (compare-and-swap on `epoch` + target region hash) so a savestate load or in-game change cannot be clobbered.
3. **Killing unrelated processes.** Never kill `EmuHawk`, `electron`, or `node` by broad process name. Stop only PIDs or background tasks you spawned.

## Design invariants

- **Shared emulator install, isolated attempt paths.** Never copy emulator binaries per attempt (breaks keybindings and Windows per-app volume settings). Keep one install and shared user-preference profile, isolate only ROM/save/checkpoint paths per attempt, and close emulators gracefully so user settings persist.
- **Validate atomic RAM snapshots, not multi-second delays.** Validate checksums/bounds per atomic read and tolerate transient single-frame tears or savestate `epoch` jumps instead of requiring multiple identical polls, which drops brief events under turbo.
- **Derive features from capabilities, not game IDs.** Feature availability (Bag, Pokémon editor, Repel, auto battle style) is derived from registered profile adapters and may be revoked at runtime if a bridge profile fails; both main and renderer must gate on effective session capabilities, and unavailable telemetry stays omitted (`undefined`) rather than defaulting to `0`.
- **Treat uncertain post-send mutations conservatively.** Once a live RAM write or checkpoint load is sent to the emulator, a disconnect, timeout, or incomplete verification (missing hash, epoch/region mismatch) is an _uncertain_ outcome, never a definite rejection; lock down or preserve safety guards until reconciled.
- **Keep `apps/sync-worker` game- and rule-agnostic.** Never hardcode game IDs, species bounds, or Nuzlocke rules in the Worker; adding a new game or rule must never require players to redeploy.

## Hit every boundary

Before calling a change done, check which boundaries apply:

- **Domain contracts (`packages/domain`).** Shared types, declarative progression specs (`progression.ts`), profile metadata, and Effect `Schema` definitions live here so desktop main, preload, renderer, and sync-worker stay in lockstep.
- **IPC surface (`apps/desktop/src/preload/ipc-contract.ts`, `src/preload/api.ts`, `src/preload/index.ts`, `src/main/index.ts`).** Declare every channel in `ipc-contract.ts` and register handlers via `handleIpc` / `handleIpcVoid` in `main/index.ts` (validating inputs with Effect `Schema` and checking `assertTrustedSender`).
- **Game profiles (`apps/desktop/src/main/game-profile.ts`, `game-contracts.ts`, `bridge-contracts.ts`, `profile-policy.ts`).** Generation folders (`gen3/`, `gen4/`, future `gen5/`) must stay isolated from each other and from Electron/service layers (enforced by `oxlint`); share pure algorithms via `live/`, `bag-codec.ts`, `pokemon-codec-helpers.ts`, and `lua/core.lua`.
- **Emulator bridge (`apps/desktop/src/main/lua/core.lua`, `src/main/lua/profiles/*.lua`, `src/main/bizhawk.ts`, `src/main/safe-ram.ts`).** Protocol changes must handle framing, timeouts, disconnects, and `epoch` resets cleanly; all live RAM writes route through `safe-ram.ts`.
- **Protocol & schema evolution (`packages/domain/src/sync.ts`, `apps/sync-worker/src/room-storage.ts`, `apps/desktop/src/main/db.ts`).** Lockin is currently a local-only, pre-release project: breaking backwards compatibility on sync protocols, room contracts, or internal schemas is totally fine when it yields a cleaner long-term structure (just bump `SYNC_PROTOCOL_VERSION` and keep desktop + worker contracts in lockstep). Never mutate the developer's live `%APPDATA%\@lockin\desktop\data` database during development or testing.
- **Reversibility.** Automatic tracker or Soul Link outcomes need an inline correction path; destructive or risky live-RAM mutations need safe bounds and/or undo.

## Where code lives

- `packages/domain/src/`: Effect `Schema` contracts for challenges, attempts, live telemetry, bag state, progression (`progression.ts`), and Soul Link sync (`core.ts`, `sync.ts`, `room-code.ts`).
- `apps/desktop/src/main/`: Electron main process:
  - `service.ts`: `LockinService` orchestrating DB, BizHawk sessions, serialized session/checkpoint operations, RAM decoding, tracker detection/projection, Bag/Pokémon editing, and Soul Link sync.
  - `db.ts`: SQLite schema & queries via `@effect/sql-sqlite-node`.
  - `errors.ts`: Shared `Data.TaggedError` domain/boundary error classes.
  - `bizhawk.ts`, `bridge-contracts.ts`, `safe-ram.ts`, `lua/core.lua`, & `lua/profiles/*.lua`: BizHawk process/config management, wire schemas, modular Lua bridge, and shared safe-RAM region read/write protocol.
  - `game-profile.ts`, `game-contracts.ts`, `profile-policy.ts`, `pokemon-types.ts`, `bag-codec.ts`, `pokemon-codec-helpers.ts`, & `live/`: Declarative game-profile registry and shared pure live-stream, PC-cache, type, Bag, and Pokémon codec helpers.
  - `gen3/`, `gen4/`: Generation-specific ROM profile extraction, charmaps, `.pk3`/`.pk4` RAM decoders, and Bag/Pokémon codecs (FireRed `BPRD` rev 0, Platinum `CPUD` rev 0).
  - `tracker/`: Live observation detector (`detector.ts`), evolution families (`families.ts`), solo Nuzlocke projector (`projector.ts`), and Soul Link projector (`soul-link-projector.ts`).
  - `sync/`: Desktop WebSocket/HTTP sync client (`client.ts`) and multi-room manager (`manager.ts`).
- `apps/desktop/src/preload/`: Typed IPC channel contract (`ipc-contract.ts`) and `window.lockin` contextBridge (`api.ts`, `index.ts`).
- `apps/desktop/src/renderer/src/`: React + Tailwind desktop UI.
- `apps/sync-worker/src/`: Cloudflare Worker entrypoint and SQLite Durable Object `RoomEngine` (`room-storage.ts`).

## Verifying

Run before committing or handing back:

```powershell
pnpm fmt
pnpm check   # oxfmt --check, oxlint --type-aware --deny-warnings (248 rules), tsc --noEmit, vitest run
pnpm build   # electron-vite build (main, preload, renderer)
```

For fast iteration during development, run targeted Vitest files directly (e.g. `pnpm vitest run apps/desktop/src/main/gen4/items.test.ts`). Add unit tests for every pure decoder, projector, codec, or storage bug fix.

## Commits

- Use concise conventional commits in plain language describing what changed (e.g. `feat(bag): ...`, `fix(soul-link): ...`, `refactor(ui): ...`).
- Never commit research or scratch notes (such as `tmp/` or `TODOS.md`).

## Pull requests

- Use a Conventional Commit title describing the player-facing or technical outcome.
- Keep descriptions proportional to the change; skip dev history, abandoned ideas, file-by-file inventories, boilerplate footers, and local harness/tool details.
- **Features & bug fixes:** use `## Problem`, `## Change`, and `## Verification` (with `### Checks` for commands actually run and a brief `Not checked:` note only when a meaningful gap remains). Call out changed defaults, DB migrations, or `SYNC_PROTOCOL_VERSION` / worker redeploy requirements under `## Change`.
- **Small refactors, cleanup, or docs** (no behavior/schema/protocol change): use `## Change` and `## Checks` only.
- **Evidence:** describe what you actually exercised and observed (e.g., game profile, BizHawk/in-game behavior, or live sync), not just "tests passed." For UI changes, attach screenshots or short recordings as native GitHub attachments.

## Taste

- Complexity belongs at the adapter boundary; projectors, codecs, and UI stay straightforward.
- Prefer Effect (`4.x`) pipelines, `Data.TaggedError` (`main/errors.ts`), and hoisted `Schema` codecs (`Schema.fromJsonString` over `JSON.parse`) at I/O, IPC, config, and bridge boundaries. Keep expected failures in the typed `Fail` channel (`Effect.fail`, `Effect.try`, `Effect.tryPromise`) rather than throwing inside `Effect.gen` or passing fallible calls to `Effect.promise` (which produce `Die` defects); keep synchronous pure codecs and projectors plain TypeScript.
- Strict TypeScript and `oxlint --type-aware --deny-warnings` with zero warnings: prefer inferred types over noisy annotations, avoid `any`, type assertions (`as`, other than `as const`), and non-null assertions (`!`), satisfy strict boolean checks, keep type imports explicit (`consistent-type-imports`), and respect enforced layer-import and restricted-API boundaries.
- React effects are only for synchronizing with external systems: derive state in render, act in event handlers, and never call `setState` synchronously in an effect body.
- Write comments sparingly, only for non-obvious invariants, ROM/hardware quirks, memory offsets, or wire formats. Avoid section separators (`// --- ... ---`, `{/* ... */}`), narration comments, and redundant JSDoc blocks.
- When a rule here conflicts with the task or the developer's explicit preference, follow the developer and update this file if the convention changed.
