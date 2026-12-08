import sinnohImg from "../../assets/maps/sinnoh.png";
import type { MapAreaNode, MapViewBox, RegionMapSpec } from "./types.ts";

// Crops out the 20px left/right DS borders and 24px bottom bar (including its 2px top border) while preserving exact 256x192 cell coordinates.
const SINNOH_VIEW_BOX: MapViewBox = { x: 20, y: 0, width: 216, height: 168 };

function computeAnchor(
  kind: MapAreaNode["kind"],
  cells: readonly (readonly [number, number])[],
): readonly [number, number] {
  if (cells.length === 0) return [0, 0];
  if (kind === "city" && cells.length > 1) {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const [cx, cy] of cells) {
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
    }
    return [(minX + maxX) / 2, (minY + maxY) / 2];
  }
  return cells[Math.floor(cells.length / 2)] ?? [0, 0];
}

function node(
  locationId: number,
  label: string,
  kind: MapAreaNode["kind"],
  hasEncounter: boolean,
  cells: readonly (readonly [number, number])[],
  aliasLocationIds?: readonly number[],
): MapAreaNode {
  const [x, y] = computeAnchor(kind, cells);
  return {
    locationId,
    ...(aliasLocationIds ? { aliasLocationIds } : {}),
    label,
    kind,
    hasEncounter,
    x,
    y,
    cells,
  };
}

export const SINNOH_REGION_MAP: RegionMapSpec = {
  id: "sinnoh",
  regionName: "Sinnoh",
  areaNamespace: null,
  gameIds: ["platinum"],
  defaultSubMapId: "sinnoh",
  subMaps: [
    {
      id: "sinnoh",
      label: "Sinnoh",
      imageUrl: sinnohImg,
      imageWidth: 256,
      imageHeight: 192,
      viewBox: SINNOH_VIEW_BOX,
      cellSize: 7,
      maxWidthPx: 432,
      nodes: [
        // Cities & towns (with indoor location aliases)
        node(1, "Twinleaf Town", "city", false, [[46, 155]]),
        node(2, "Sandgem Town", "city", false, [[60, 148]]),
        node(
          3,
          "Floaroma Town",
          "city",
          false,
          [
            [60, 99],
            [60, 106],
          ],
          [58, 95],
        ),
        node(
          4,
          "Solaceon Town",
          "city",
          false,
          [
            [144, 106],
            [151, 106],
          ],
          [100],
        ),
        node(5, "Celestic Town", "city", false, [[123, 78]]),
        node(
          6,
          "Jubilife City",
          "city",
          false,
          [
            [53, 127],
            [53, 134],
            [60, 127],
            [60, 134],
          ],
          [90, 91, 92, 93, 118],
        ),
        node(
          7,
          "Canalave City",
          "city",
          false,
          [
            [32, 120],
            [32, 127],
          ],
          [103],
        ),
        node(
          8,
          "Oreburgh City",
          "city",
          false,
          [
            [81, 127],
            [88, 127],
            [88, 134],
          ],
          [94],
        ),
        node(
          9,
          "Eterna City",
          "city",
          false,
          [
            [88, 78],
            [88, 85],
            [95, 78],
          ],
          [96, 121, 122],
        ),
        node(
          10,
          "Hearthome City",
          "city",
          false,
          [
            [123, 113],
            [123, 120],
            [130, 113],
            [130, 120],
          ],
          [56, 97, 98, 99],
        ),
        node(11, "Pastoria City", "city", false, [
          [151, 141],
          [151, 148],
          [158, 141],
          [158, 148],
        ]),
        node(
          12,
          "Veilstone City",
          "city",
          false,
          [
            [172, 92],
            [172, 99],
            [179, 92],
            [179, 99],
          ],
          [71, 101, 102],
        ),
        node(
          13,
          "Sunyshore City",
          "city",
          false,
          [
            [207, 127],
            [207, 134],
            [214, 127],
            [214, 134],
          ],
          [104, 105],
        ),
        node(14, "Snowpoint City", "city", false, [
          [102, 8],
          [102, 15],
        ]),
        node(15, "Pokémon League", "city", false, [
          [207, 85],
          [207, 92],
        ]),
        node(
          81,
          "Fight Area",
          "city",
          false,
          [
            [158, 57],
            [165, 57],
          ],
          [80, 111, 112, 113, 114, 115, 116],
        ),
        node(82, "Survival Area", "city", false, [[165, 36]], [120]),
        node(83, "Resort Area", "city", false, [[200, 64]], [119]),

        // Routes 201..230 (exact pokeplatinum town map cells)
        node(16, "Route 201", "route", true, [
          [46, 148],
          [53, 148],
        ]),
        node(17, "Route 202", "route", true, [[60, 141]]),
        node(18, "Route 203", "route", true, [
          [67, 127],
          [74, 127],
        ]),
        node(19, "Route 204", "route", true, [
          [60, 113],
          [60, 120],
        ]),
        node(20, "Route 205", "route", true, [
          [67, 92],
          [67, 99],
          [67, 106],
          [81, 78],
        ]),
        node(21, "Route 206", "route", true, [
          [88, 92],
          [88, 99],
          [88, 106],
          [88, 113],
        ]),
        node(22, "Route 207", "route", true, [
          [88, 120],
          [95, 120],
        ]),
        node(23, "Route 208", "route", true, [
          [109, 120],
          [116, 120],
        ]),
        node(24, "Route 209", "route", true, [
          [137, 120],
          [144, 113],
          [144, 120],
        ]),
        node(
          25,
          "Route 210",
          "route",
          true,
          [
            [130, 78],
            [137, 78],
            [144, 78],
            [144, 85],
            [144, 92],
            [144, 99],
          ],
          [108],
        ),
        node(26, "Route 211", "route", true, [
          [102, 78],
          [116, 78],
        ]),
        node(
          27,
          "Route 212",
          "route",
          true,
          [
            [123, 127],
            [123, 134],
            [123, 141],
            [123, 148],
            [130, 148],
            [137, 148],
            [144, 148],
          ],
          [106],
        ),
        node(
          28,
          "Route 213",
          "route",
          true,
          [
            [165, 141],
            [165, 148],
            [172, 141],
            [172, 148],
            [179, 141],
            [179, 148],
          ],
          [107],
        ),
        node(29, "Route 214", "route", true, [
          [179, 106],
          [179, 113],
          [179, 120],
        ]),
        node(30, "Route 215", "route", true, [
          [151, 92],
          [158, 92],
          [165, 92],
        ]),
        node(31, "Route 216", "route", true, [
          [88, 50],
          [95, 50],
          [102, 50],
        ]),
        node(32, "Route 217", "route", true, [
          [88, 22],
          [88, 29],
          [88, 36],
          [88, 43],
        ]),
        node(33, "Route 218", "route", true, [
          [39, 127],
          [46, 127],
        ]),
        node(34, "Route 219", "route", true, [[60, 155]]),
        node(35, "Route 220", "route", true, [
          [60, 162],
          [67, 162],
        ]),
        node(
          36,
          "Route 221",
          "route",
          true,
          [
            [74, 162],
            [81, 162],
            [88, 162],
          ],
          [55],
        ),
        node(37, "Route 222", "route", true, [
          [186, 134],
          [193, 134],
          [200, 134],
        ]),
        node(38, "Route 223", "route", true, [
          [207, 99],
          [207, 106],
          [207, 113],
          [207, 120],
        ]),
        node(39, "Route 224", "route", true, [
          [214, 78],
          [214, 85],
          [221, 71],
          [221, 78],
        ]),
        node(40, "Route 225", "route", true, [
          [158, 36],
          [158, 43],
          [158, 50],
        ]),
        node(41, "Route 226", "route", true, [
          [172, 36],
          [179, 36],
          [186, 36],
        ]),
        node(42, "Route 227", "route", true, [
          [186, 22],
          [186, 29],
        ]),
        node(
          43,
          "Route 228",
          "route",
          true,
          [
            [193, 36],
            [193, 43],
            [193, 50],
          ],
          [125],
        ),
        node(44, "Route 229", "route", true, [
          [193, 57],
          [200, 57],
        ]),
        node(45, "Route 230", "route", true, [
          [172, 57],
          [179, 57],
          [186, 57],
        ]),

        // Lakes, Lakefronts & Wild-Encounter Dungeons
        node(46, "Oreburgh Mine", "dungeon", true, [[88, 134]]),
        node(47, "Valley Windworks", "dungeon", true, [[74, 106]]),
        node(48, "Eterna Forest", "dungeon", true, [
          [67, 78],
          [67, 85],
          [74, 78],
          [74, 85],
        ]),
        node(49, "Fuego Ironworks", "dungeon", true, [[60, 92]]),
        node(
          50,
          "Mt. Coronet",
          "dungeon",
          true,
          [
            [102, 99],
            [102, 106],
            [102, 113],
            [102, 120],
            [109, 50],
            [109, 57],
            [109, 64],
            [109, 71],
            [109, 78],
            [109, 85],
            [109, 92],
            [109, 99],
          ],
          [51, 86, 117, 124],
        ),
        node(52, "Great Marsh", "dungeon", true, [[158, 141]]),
        node(53, "Solaceon Ruins", "dungeon", true, [[151, 106]]),
        node(54, "Victory Road", "dungeon", true, [[207, 92]]),
        node(57, "Ravaged Path", "dungeon", true, [[60, 120]]),
        node(59, "Oreburgh Gate", "dungeon", true, [[74, 127]]),
        node(61, "Sendoff Spring", "dungeon", true, [[186, 120]]),
        node(62, "Turnback Cave", "dungeon", true, [[186, 120]]),
        node(64, "Snowpoint Temple", "dungeon", true, [[102, 8]]),
        node(65, "Wayward Cave", "dungeon", true, [[88, 99]]),
        node(66, "Ruin Maniac Cave", "dungeon", true, [[179, 106]]),
        node(67, "Maniac Tunnel", "dungeon", true, [
          [151, 106],
          [179, 106],
        ]),
        node(68, "Trophy Garden", "dungeon", true, [[123, 134]]),
        node(69, "Iron Island", "dungeon", true, [[46, 71]], [123]),
        node(70, "Old Chateau", "dungeon", true, [[74, 78]]),
        node(72, "Verity Lakefront", "route", false, [
          [32, 141],
          [32, 148],
          [39, 141],
          [39, 148],
        ]),
        node(
          73,
          "Valor Lakefront",
          "route",
          true,
          [
            [172, 127],
            [172, 134],
            [179, 127],
            [179, 134],
          ],
          [109, 110],
        ),
        node(74, "Acuity Lakefront", "route", true, [
          [88, 8],
          [88, 15],
          [95, 8],
          [95, 15],
        ]),
        node(75, "Spring Path", "route", false, [
          [186, 113],
          [186, 120],
          [193, 113],
          [193, 120],
        ]),
        node(76, "Lake Verity", "dungeon", true, [[39, 148]], [87]),
        node(77, "Lake Valor", "dungeon", true, [[179, 127]], [88]),
        node(78, "Lake Acuity", "dungeon", true, [[88, 15]], [89]),
        node(84, "Stark Mountain", "dungeon", true, [[186, 15]]),
        node(60, "Fullmoon Island", "dungeon", false, [[32, 22]]),
        node(79, "Newmoon Island", "dungeon", false, [[53, 22]]),
        node(63, "Flower Paradise", "dungeon", false, [[221, 8]]),
        node(85, "Seabreak Path", "route", false, [
          [221, 15],
          [221, 22],
          [221, 29],
          [221, 36],
          [221, 43],
          [221, 50],
          [221, 57],
          [221, 64],
        ]),
      ],
      gyms: [
        {
          id: "pt_roark",
          locationId: 8,
          badgeId: 25,
          bit: 0,
          badgeName: "Coal",
          leaderName: "Roark",
          specialty: "Rock",
          aceLevel: 14,
        },
        {
          id: "pt_gardenia",
          locationId: 9,
          badgeId: 26,
          bit: 1,
          badgeName: "Forest",
          leaderName: "Gardenia",
          specialty: "Grass",
          aceLevel: 22,
        },
        {
          id: "pt_fantina",
          locationId: 10,
          badgeId: 29,
          bit: 4,
          badgeName: "Relic",
          leaderName: "Fantina",
          specialty: "Ghost",
          aceLevel: 26,
        },
        {
          id: "pt_maylene",
          locationId: 12,
          badgeId: 27,
          bit: 2,
          badgeName: "Cobble",
          leaderName: "Maylene",
          specialty: "Fighting",
          aceLevel: 32,
        },
        {
          id: "pt_wake",
          locationId: 11,
          badgeId: 28,
          bit: 3,
          badgeName: "Fen",
          leaderName: "Crasher Wake",
          specialty: "Water",
          aceLevel: 37,
        },
        {
          id: "pt_byron",
          locationId: 7,
          badgeId: 30,
          bit: 5,
          badgeName: "Mine",
          leaderName: "Byron",
          specialty: "Steel",
          aceLevel: 41,
        },
        {
          id: "pt_candice",
          locationId: 14,
          badgeId: 31,
          bit: 6,
          badgeName: "Icicle",
          leaderName: "Candice",
          specialty: "Ice",
          aceLevel: 44,
        },
        {
          id: "pt_volkner",
          locationId: 13,
          badgeId: 32,
          bit: 7,
          badgeName: "Beacon",
          leaderName: "Volkner",
          specialty: "Electric",
          aceLevel: 50,
        },
        {
          id: "pt_league",
          locationId: 15,
          badgeId: null,
          bit: null,
          badgeName: "Sinnoh League",
          leaderName: "Elite Four & Cynthia",
          specialty: "League",
          aceLevel: 62,
          isLeague: true,
          championBossBit: 18,
        },
      ],
    },
  ],
};
