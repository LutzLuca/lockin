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
- **Keep `apps/sync-worker` game- and rule-agnostic.** Never hardcode game IDs, species bounds, or Nuzlocke rules in the Worker; adding a new game or rule must never require players to redeploy.

## Hit every boundary

Before calling a change done, check which boundaries apply:

- **Domain contracts (`packages/domain`).** Shared types and Effect `Schema` definitions live here so desktop main, preload, renderer, and sync-worker stay in lockstep.
- **IPC surface (`apps/desktop/src/main/index.ts`, `src/preload/api.ts`, `src/preload/index.ts`).** Every renderer-callable method validates inputs with Effect `Schema` in `index.ts` and checks `assertTrustedSender`.
- **Emulator bridge (`apps/desktop/src/main/lua/core.lua`, `src/main/lua/profiles/*.lua`, `src/main/bizhawk.ts`, `src/main/safe-ram.ts`).** Protocol changes must handle framing, timeouts, disconnects, and `epoch` resets cleanly.
- **Protocol & schema evolution (`packages/domain/src/sync.ts`, `apps/sync-worker/src/room-storage.ts`, `apps/desktop/src/main/db.ts`).** Lockin is currently a local-only, pre-release project: breaking backwards compatibility on sync protocols, room contracts, or internal schemas is totally fine when it yields a cleaner long-term structure (just bump `SYNC_PROTOCOL_VERSION` and keep desktop + worker contracts in lockstep). Never mutate the developer's live `%APPDATA%\@lockin\desktop\data` database during development or testing.
- **Reversibility.** Automatic tracker or Soul Link outcomes need an inline correction path; destructive or risky live-RAM mutations need safe bounds and/or undo.

## Where code lives

- `packages/domain/src/`: Effect `Schema` contracts for challenges, attempts, live telemetry, bag state, and Soul Link sync (`core.ts`, `sync.ts`, `room-code.ts`).
- `apps/desktop/src/main/`: Electron main process:
  - `service.ts`: `LockinService` orchestrating DB, BizHawk sessions, RAM decoding, tracker detection/projection, Bag operations, and Soul Link sync.
  - `db.ts`: SQLite schema & queries via `@effect/sql-sqlite-node`.
  - `bizhawk.ts`, `safe-ram.ts`, `lua/core.lua`, & `lua/profiles/*.lua`: BizHawk process/config management, modular Lua bridge, and shared safe-RAM region read/write protocol.
  - `game-profile.ts`: Game-profile dispatch across supported ROMs (`gen3`, `gen4`).
  - `gen3/`: FireRed (`BPRD` rev 0) ROM profile extraction, charmap, `.pk3` RAM decoder, and encrypted Bag/item codec.
  - `gen4/`: Platinum (`CPUD` rev 0) ROM profile extraction, `.pk4` RAM decoder, evolution families, primary types, and Bag/item codec.
  - `tracker/`: Live observation detector (`detector.ts`), solo Nuzlocke projector (`projector.ts`), and Soul Link projector (`soul-link-projector.ts`).
  - `sync/`: Desktop WebSocket/HTTP sync client (`client.ts`) and multi-room manager (`manager.ts`).
- `apps/desktop/src/preload/`: Typed `window.lockin` contextBridge (`api.ts`, `index.ts`).
- `apps/desktop/src/renderer/src/`: React + Tailwind desktop UI.
- `apps/sync-worker/src/`: Cloudflare Worker entrypoint and SQLite Durable Object `RoomEngine` (`room-storage.ts`).

## Verifying

Run before committing or handing back:

```powershell
pnpm fmt
pnpm check   # oxfmt --check, oxlint --type-aware (228 rules), tsc --noEmit, vitest run
pnpm build   # electron-vite build (main, preload, renderer)
```

For fast iteration during development, run targeted Vitest files directly (e.g. `pnpm vitest run apps/desktop/src/main/gen4/items.test.ts`). Add unit tests for every pure decoder, projector, codec, or storage bug fix.

## Commits

- Use concise conventional commits in plain language describing what changed (e.g. `feat(bag): ...`, `fix(soul-link): ...`, `refactor(ui): ...`).
- Never commit research or scratch notes (such as `tmp/` or `TODOS.md`).

## Taste

- Complexity belongs at the adapter boundary; projectors, codecs, and UI stay straightforward.
- Prefer Effect pipelines and Effect `Schema` decoding at I/O, IPC, config, and bridge boundaries over ad-hoc `try/catch` or manual runtime type checks.
- Strict TypeScript and `oxlint --type-aware` with zero warnings: prefer inferred types over noisy annotations, avoid `any` and non-null assertions (`!`), keep type imports explicit (`consistent-type-imports`).
- React effects are only for synchronizing with external systems: derive state in render, act in event handlers, and never call `setState` synchronously in an effect body.
- Write comments sparingly, only for non-obvious invariants, ROM/hardware quirks, memory offsets, or wire formats. Avoid section separators (`// --- ... ---`, `{/* ... */}`), narration comments, and redundant JSDoc blocks.
- When a rule here conflicts with the task or the developer's explicit preference, follow the developer and update this file if the convention changed.
