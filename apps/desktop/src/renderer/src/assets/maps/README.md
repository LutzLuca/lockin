These five region maps reuse original game artwork, palettes and tilemaps from
the pret matching decompilation projects. They are not newly drawn maps.
Pokémon artwork belongs to its respective rights holders (Nintendo, Creatures,
GAME FREAK); the pret projects do not grant ownership of that artwork.
These assets are provided for the local tracker alongside the user's own games.

Sources pinned for reproducibility:

- [pokefirered 037335f4](https://github.com/pret/pokefirered/tree/037335f4c725d7c9aecdac87066f2002b4bd7e14):
  `graphics/region_map/region_map.png`, `region_map.pal`, `kanto.bin`,
  `sevii_123.bin`, `sevii_45.bin`, `sevii_67.bin`;
  `src/data/region_map/region_map_layout_*.h`, `region_map_sections.json`;
  `data/maps/map_groups.json`, `src/data/wild_encounters.json`.
- [pokeplatinum 1dc13dce](https://github.com/pret/pokeplatinum/tree/1dc13dcea40c04ab53f1f607de46023dc409ef20):
  `res/graphics/town_map/top_screen_map_tiles.png`, `top_screen_map.pal`,
  `top_screen_region_bg_tilemap.NSCR`, `top_screen_region_map_tilemap.NSCR`;
  `res/field/matrices/map_matrix_000.json`, `res/town_map/town_map_data.json`,
  `res/text/location_names.json`, `include/data/map_headers.h`,
  `generated/map_headers.txt`, `include/applications/town_map/defs.h`,
  `res/field/events/*.json`, `src/applications/town_map/context.c`,
  `tools/nitrogfx/{main,gfx,convert_png}.c` (palette-less grayscale encoding).

Rebuild the PNGs and `src/region-atlas-data.ts` with Pillow installed:

```sh
python scripts/build-region-atlas.py C:/path/to/pokefirered C:/path/to/pokeplatinum
bash scripts/pnpm.sh exec prettier --write src/region-atlas-data.ts
```

The script checks source revisions, reads source assets without building or
modifying either checkout, and composes the game's tile graphics with their
palette banks and flip flags. Location overlays use source map grids and town
map cursor offsets. Off-matrix Sinnoh areas use their original warp links to
surface entrances, matching the game's exit-location approach. All source
entrances are retained; an interior's ledger ID stays separate from its entrance's
route/city ID. Shared markers offer a named-area chooser. Areas without source
coordinates remain selectable by name; no positions are fabricated.
Sinnoh uses the original base town map (some special
event locations are hidden in its original artwork).

Encounter species/levels/types are decoded separately from each run's actual ROM.
The artwork and static coordinates do not provide vanilla encounter lists.
