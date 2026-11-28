# Lockin

Local-first desktop launcher and live tracker for Pokémon **Nuzlocke** and **Soul Link** challenges. Lockin isolates challenges, attempts, randomized ROMs, and checkpoints, tracks gameplay automatically, and optionally syncs Soul Link rooms in real time.

## Features

- **Isolated Challenges & Attempts:** Manage multiple Solo and Soul Link challenges with separate ROMs, seeds, saves, and BizHawk checkpoints.
- **PokeRandoZX Integration:** Generate fresh randomized attempts directly from an exported `.rnqs` preset.
- **Automatic Nuzlocke Tracking:** Live party, PC box, location, badge, battle, and trainer item-usage tracking, automatic Poké Ball rule activation, duplicate-family hints, inline corrections (`Roster`, `Area Encounters`, `Graveyard`), and replayable debug trace export.
- **Real-Time Soul Link Sync (`apps/sync-worker`):** Cloudflare Worker + SQLite Durable Object sync with live player presence, automatic Starter and route/encounter pairing, shared dupes clause, linked-death propagation with mid-battle grace, broken-link warnings, manual overrides, and multi-run support.
- **Overworld Bag & QoL Editor:** Edit Bag items safely in the overworld with quick top-ups (including `999×` Rare Candies), randomized TM move names, and an optional starter Rare Candies Soul Link rule.

## Supported Games

- **Pokémon FireRed (German, `BPRD` rev 0)** via BizHawk (mGBA core)
- **Pokémon Platinum (German, `CPUD` rev 0)** via BizHawk (melonDS core)

## Prerequisites

- **Node.js** `>= 24` and **pnpm** (`12.x`)
- **BizHawk** `2.11.1+` (`EmuHawk.exe`)
- **Java Runtime** + **PokeRandoZX.jar** _(optional, for in-app attempt randomization)_
- Clean legally obtained Pokémon ROMs

## Quickstart

```powershell
pnpm install

# Start the desktop app in dev mode
pnpm dev

# Optional: start the local Soul Link sync worker (http://127.0.0.1:8787)
pnpm dev:sync
```

### Multi-Instance Soul Link Dev Testing

Run two isolated desktop profiles side-by-side against the local sync worker:

```powershell
# Terminal 1: local Cloudflare Durable Object sync worker
pnpm dev:sync

# Terminal 2: Player 1 (default profile)
pnpm dev

# Terminal 3: Player 2 (isolated profile)
pnpm --filter @lockin/desktop dev -- --profile=p2
```

## Scripts

```powershell
pnpm check      # Format check, type-aware lint, typecheck across all packages, and tests
pnpm fmt        # Format repository with oxfmt
pnpm lint       # Run oxlint --type-aware
pnpm typecheck  # Typecheck all workspace packages
pnpm test       # Run Vitest unit & integration suites
pnpm build      # Production Electron build (main, preload, renderer)
```

## Monorepo Layout

- `packages/domain`: Effect `Schema` contracts and shared pure domain types/helpers for tracker, bag, and Soul Link sync.
- `apps/desktop`: Electron main process (`src/main`), preload bridge (`src/preload`), and React + Tailwind renderer (`src/renderer`).
- `apps/sync-worker`: Cloudflare Worker + SQLite Durable Object Soul Link sync server (`wrangler`).
