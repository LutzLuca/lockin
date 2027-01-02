# Lockin

Local-first Windows desktop launcher and live companion for Pokémon **Nuzlocke** and **Soul Link** challenges. Lockin isolates challenges, attempts, randomized ROMs, and checkpoints, tracks gameplay automatically from BizHawk, and syncs Soul Link rooms in real time over your group's Cloudflare Worker.

## Supported Games

Lockin supports live tracking, level caps and interactive region maps for these builds.

- **Pokémon FireRed (German `BPRD` and English USA/Europe `BPRE`, rev 0) and LeafGreen (German, `BPGD` rev 0)** via BizHawk (mGBA core)
- **Pokémon Emerald (German `BPED` and English `BPEE`, rev 0)** via BizHawk (mGBA core)
- **Pokémon Platinum (German `CPUD` and English USA `CPUE`, rev 0)** via BizHawk (melonDS core)
- **Pokémon HeartGold (US English, `IPKE` rev 0 or German, `IPKD` rev 0) and SoulSilver (US English, `IPGE` rev 0 or German, `IPGD` rev 0)** via BizHawk (melonDS core)
- **Pokémon Black 2 (German `IRED` and English `IREO`, rev 0)** via BizHawk (melonDS core).

Soul Link players can mix German and English copies of FireRed, Emerald, Platinum, HeartGold, SoulSilver and Black 2. Lockin prefers the host’s exact ROM, then the selected language when available, and matches encounters by location ID. FireRed can pair with LeafGreen and HeartGold can pair with SoulSilver. Sync protocol 4 requires an updated Worker and desktop clients for 16-badge events.

HeartGold and SoulSilver track both regions, all 16 badges, the Pokémon League and Red. Live tracking is read-only for these builds. Bag and Pokémon edits, steady Repel and automatic battle style stay disabled until live write safety and save persistence are verified. The optional TM compatibility patch applies to generated ROMs.

## Player Quickstart (Windows)

Players do **not** need Node.js, pnpm, Git, or a Cloudflare account to play.

1. **Install Lockin:** Download `Lockin-Setup-<version>-x64.exe` from the [GitHub Releases](https://github.com/LutzLuca/lockin/releases) page and run it (per-user installer, no admin prompt required).
   - _Note on Windows SmartScreen:_ Release builds are currently unsigned, so Windows may show _"Windows protected your PC"_. Click **More info → Run anyway**, and optionally verify the installer hash against `SHA256SUMS.txt`.
2. **Install BizHawk (`2.11.1+`):** Install [BizHawk](https://tasvideos.org/BizHawk) and its prerequisites. Open `EmuHawk.exe` once to configure your controls and audio — Lockin shares your BizHawk preferences across runs.
3. **Configure Tools:** Open **Lockin → Settings → Tools** and select your `EmuHawk.exe`.
   - _Optional (for randomized runs):_ Install a Java Runtime and select your `PokeRandoZX.jar` (plus `java.exe` if Java is not on your `PATH`).
4. **Add Your ROMs:** Open **Library** and click **Add ROM** or **Scan Folder** to index your legally obtained clean ROMs.
5. **Start Playing:**
   - **Solo:** Click **New Solo**, choose a ROM, customize rules or randomizer settings, and launch.
   - **Soul Link:** Paste your group's Cloudflare Worker URL in **Settings → Soul Link** (or directly inside the Create/Join dialog if you play with multiple groups), then click **Create Soul Link** or **Join Code**.
6. **Save & Close Safely:** Use **Save & Close** (or close the Lockin window normally — Lockin saves a checkpoint before closing BizHawk). Closing BizHawk via `Alt+F4` or **Close Without Saving** intentionally rewinds tracker history to your last saved checkpoint.

### Updating Lockin

Lockin checks [GitHub Releases](https://github.com/LutzLuca/lockin/releases) automatically on startup (or manually in **Settings → About → Check for updates**) and shows a banner when a newer version is available. Download the newer `Lockin-Setup-<version>-x64.exe` and run it — it replaces the app cleanly while preserving your database, attempts, checkpoints, and Soul Link rooms in `%APPDATA%\Lockin\data`.

---

## Features

- **Isolated Challenges & Attempts:** Separate saves, randomized ROMs, and BizHawk checkpoints per attempt while preserving your single shared BizHawk install and keybindings.
- **ROM Library & Folder Scanner:** Automatically identifies game, region, revision, and live-tracking compatibility.
- **Configurable Rules & Saved Presets:** Dupes clause (`family` / `branch` / `off`), encounter caps, shiny clause (`joker` / `route_alternative`), level caps (`all_major` / `gyms_and_league`), E4 healing cap, battle style Set, and whole-run or prospective rule changes.
- **Built-in Randomizer Editor & `.rnqs` Support:** Configure PokeRandoZX settings directly in Lockin, save reusable presets, or import existing `.rnqs` files.
- **Automatic Live Tracking & Inline Corrections:** Live party, PC box, location, badge, battle, level cap, region map, and trainer item-usage tracking, plus inline corrections across `Roster`, `Area Encounters`, and `Graveyard`.
- **Live Catch Odds** — Click the Poké Ball beside a catchable opponent to see the chance per throw and how many of each ball you have left. Balls appear in Bag order, including Apricorn Balls in HeartGold and SoulSilver. Safari and Bug-Catching Contest battles show the remaining Safari Balls or Sport Balls.
- **Rolling Auto-Checkpoints & Timeline Rewind:** Manual and milestone/interval checkpoints anchored to event history, with safe restore and wipe-rollback confirmation.
- **Overworld Bag, Steady Repel & Pokémon Editor:** Safe overworld RAM edits (e.g. one stack of Rare Candies, randomized TM names, Steady Repel, party quick-edit/spawn with undo).
- **Real-Time Soul Link Sync (`apps/sync-worker`):** Live lobby readiness, automatic starter & route pairing, shared dupes, linked-death propagation with mid-battle grace, broken-link warnings, inline overrides, and unanimous next-run voting.

---

## Setting Up a Free Cloudflare Sync Worker (For Your Group)

Lockin has no central global server. One person in a Soul Link group deploys `apps/sync-worker` once to their own **free Cloudflare account** (Workers Free Plan includes SQLite Durable Objects — plenty for friend groups at $0):

```powershell
# 1. Install dependencies (requires Node.js >= 24 and pnpm 12)
pnpm install

# 2. Authenticate with your free Cloudflare account
pnpm --filter @lockin/sync-worker exec wrangler login

# 3. Deploy the sync worker
pnpm --filter @lockin/sync-worker run deploy
```

Wrangler prints your Worker URL (for example `https://lockin-sync-worker.<your-subdomain>.workers.dev`). Share that URL with your group — everyone pastes it into **Lockin → Settings → Soul Link** (or into the Create/Join dialog). Multiple rooms and multiple groups can share one Worker URL, or each group can run its own.

> You only ever need to re-deploy the Worker if `apps/sync-worker` or the sync protocol version changes; adding new games or rules does not require re-deploying.

---

## Developer Setup

### Prerequisites

- **Node.js** `>= 24` and **pnpm** (`12.23.0`)
- **BizHawk** `2.11.1+` (`EmuHawk.exe`)
- **Java Runtime** + **PokeRandoZX.jar** _(optional, for in-app attempt randomization)_

### Local Development

```powershell
pnpm install

# Start the desktop app in dev mode
pnpm dev

# Optional: start the local Soul Link sync worker (http://127.0.0.1:8787)
pnpm dev:sync
```

To keep a separate library for local development, set `MAIN_VITE_LOCKIN_PROFILE=playtest` in
`apps/desktop/.env.development.local`. The primary `pnpm dev` instance uses that profile until
you remove the setting. Explicit `--profile`, `LOCKIN_PROFILE` and `LOCKIN_DATA_DIR` take precedence.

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

### Scripts

```powershell
pnpm check        # Format check, type-aware lint, typecheck across all packages, and tests
pnpm fmt          # Format repository with oxfmt
pnpm lint         # Run oxlint --type-aware
pnpm typecheck    # Typecheck all workspace packages
pnpm test         # Run Vitest unit & integration suites
pnpm build        # Production Electron build (main, preload, renderer)
pnpm package:win  # Build self-contained Windows x64 NSIS installer + SHA256SUMS.txt
```

### Verifying English rev 0 profiles

Set `LOCKIN_TEST_BPRE_ROM`, `LOCKIN_TEST_BPEE_ROM`, `LOCKIN_TEST_CPUE_ROM` or `LOCKIN_TEST_IREO_ROM` to extracted rev 0 ROM paths to include the corresponding English catalog and boss level checks in `pnpm check`. The tests read the files without changing them.

- **FireRed `BPRE`** matched retail SHA-1 `41cb23d8dccc8ebd7c649cd8fbb58eeace6e2fdc`. ROM literals and the [English symbol table](https://github.com/40Cakes/pokebot-gen3/blob/d8c6a71378c2592e6e0dbf97790a99f913cc546d/modules/data/symbols/pokefirered.sym) confirmed the RAM roots, Thumb callbacks, blocking tasks and Teachy TV range. Both 58-entry TM/HM tables agreed.
- **Emerald `BPEE`** All 20 [Thumb callbacks and tasks](apps/desktop/src/main/lua/layouts/bpee_rev0.lua) have ROM references and match the [Emerald symbols](https://github.com/pret/pokeemerald/blob/34801648e774770df81fe27968075429778ebe31/pokeemerald.sym). The [shared RAM layout](apps/desktop/src/main/lua/profiles/emerald.lua) matches the save and PC pointer slots at `0x03005D8C/90/94`, `gMain` at `0x030022C0`, `gTasks` at `0x03005E00`, and the script, menu, party and battle globals.
- **Platinum `CPUE`** was checked with a CPUE dump (SHA-1 `c5072bf51a5ecc51ade99d3506c023f5bac3eeb3`). Its whole-file hash differs from the No-Intro image (`ce81046eda7d232513069519cb2085349896dec7`). The secure area starts with `FF DE FF E7 FF DE FF E7` at file offset `0x4000`, and the ARM9 CRC32 matched `4D104949`. Checks covered the save, field and application pointers, encounter tasks, battle template at `0x020EA358`, overlays 5 and 16, all 593 map labels and the personal, move, trainer and message archives.
- **Black 2 `IREO`** The [build layout](apps/desktop/src/main/lua/layouts/ireo_rev0.lua) matches the [Black 2 symbols](https://github.com/fuddlesworth/pokebw2/tree/0d9be105b563c48dbff260a1e8d2e127f91ae35b/config/b2_us/arm9) and decoded binaries. ARM9 references GameSystem at `0x021410F4`, capture power at `0x021410C0 + 0x0A/0x24` and machines at `0x02090C84`. Overlay 36 uses `0x0217F6D5` and `0x0218185D` for field update and event provider. Battle and return use `0x02199C09` in overlay 167 and `0x0219CEF5` in overlay 166. CRC32 values for **decompressed** ARM9, overlay 36 and overlay 167 are `FAF9D733`, `4CF872D1` and `26B6E3C0`.

**Live verification pending for all four English builds.** The write gates have been exercised with simulated RAM. Before relying on writes, use disposable saves in BizHawk with mGBA and melonDS (DS mode). Check party and PC updates, wild captures and trainer battles at normal speed and in turbo. Confirm that only idle overworld play allows edits. Check menus, Bag, Party, PC, shops, dialogue, scripted movement, warps, saving, battle entry and return. Verify that a savestate restore or changed region rejects stale writes, then check readback and save/reload persistence for Bag, Pokémon, battle style and Repel changes.

### Releasing a New Windows Build

1. Bump `"version"` in `apps/desktop/package.json` (for example `"0.1.0"`) and merge to `master`.
2. Push a matching version tag:
   ```powershell
   git tag -a v0.1.0 -m "v0.1.0"
   git push origin v0.1.0
   ```
3. GitHub Actions (`.github/workflows/release.yml`) verifies `pnpm check`, packages `Lockin-Setup-<version>-x64.exe` + `SHA256SUMS.txt`, and publishes them to the repository's GitHub Releases tab.

### Monorepo Layout

- `packages/domain`: Effect `Schema` contracts and shared pure domain types/helpers for tracker, bag, progression, randomizer presets, and Soul Link sync.
- `apps/desktop`: Electron main process (`src/main`), preload bridge (`src/preload`), React + Tailwind renderer (`src/renderer`), and Windows packaging script (`scripts/package-win.ts`).
- `apps/sync-worker`: Cloudflare Worker + SQLite Durable Object Soul Link sync server (`wrangler`).

## License

[MIT](LICENSE)
