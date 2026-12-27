# Region Map Assets

The six region map PNGs (`kanto.png`, `sevii_123.png`, `sevii_45.png`,
`sevii_67.png`, `hoenn.png`, and `sinnoh.png`) reuse original Town Map /
PokéNav artwork, palettes, and tilemaps composed from the pinned `pret`
matching decompilation projects:

- [pokefirered `037335f4`](https://github.com/pret/pokefirered/tree/037335f4c725d7c9aecdac87066f2002b4bd7e14):
  `graphics/region_map/region_map.png`, `region_map.pal`, `kanto.bin`,
  `sevii_123.bin`, `sevii_45.bin`, `sevii_67.bin`;
  `src/data/region_map/region_map_layout_*.h`, `region_map_sections.json`.
- [pokeemerald](https://github.com/pret/pokeemerald):
  `graphics/pokenav/region_map/map.png`, `map.pal`, `map.bin`;
  `src/data/region_map/region_map_layout.h`, `region_map_sections.json`.
- [pokeplatinum `1dc13dce`](https://github.com/pret/pokeplatinum/tree/1dc13dcea40c04ab53f1f607de46023dc409ef20):
  `res/graphics/town_map/top_screen_map_tiles.png`, `top_screen_map.pal`,
  `top_screen_region_bg_tilemap.NSCR`, `top_screen_region_map_tilemap.NSCR`,
  `fly_destination_blocks.png`; `src/applications/town_map/graphics.c` (BG2/BG3
  hardware alpha blend `28, 4`) and `fly_locations.c` (`sFlyLocations` city/town
  block layer); `res/field/matrices/map_matrix_000.json`,
  `res/town_map/town_map_data.json`.

Black 2 uses PokéWiki's [Einall Town Map for Black 2 and White 2](<https://www.pokewiki.de/Datei:Map_Einall_(S2W2).png>)
(`unova.png`, 256 × 168). The [interactive region map](https://www.pokewiki.de/Einall)
provided reference coordinates. Locations and encounter availability follow the
German IRED rev 0 zone headers and location bank 109.

The HeartGold and SoulSilver maps (`johto.svg` and `hgss-kanto.svg`) are original schematics. Their interactive locations use HGSS map section IDs across languages.

Pokémon artwork belongs to its respective rights holders (Nintendo, Creatures,
GAME FREAK); the `pret` projects do not grant ownership of that artwork. These
checked-in PNGs are used alongside the user's own local ROMs in the desktop
companion. Tile coordinates and metadata live in `src/renderer/src/lib/maps/`.
