const FRLG_ENCOUNTER_LOCATION_IDS: ReadonlySet<number> = new Set([
  99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118,
  119, 120, 121, 122, 123, 124, 125, 126, 127, 131, 132, 135, 136, 138, 139, 140, 141, 142, 150,
  151, 152, 153, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 175, 176, 177, 178,
  179, 181, 182, 183, 184, 186, 188, 189, 190, 191, 192, 193, 194, 195,
]);

const HOENN_ENCOUNTER_LOCATION_IDS: ReadonlySet<number> = new Set([
  2, 6, 7, 8, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32,
  33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 57,
  59, 60, 61, 62, 63, 64, 65, 67, 68, 69, 70, 71, 72, 74, 75, 76, 77, 79, 85, 198, 199, 202, 206,
  207, 208, 209, 210,
]);

const SINNOH_ENCOUNTER_LOCATION_IDS: ReadonlySet<number> = new Set([
  16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39,
  40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 57, 59, 61, 62, 64, 65, 66, 67,
  68, 69, 70, 73, 74, 76, 77, 78, 84, 86, 87, 88, 89, 106, 107, 108, 109, 110, 117, 123, 124, 125,
]);

// HGSS map sections with regular or Headbutt encounters across Johto and Kanto.
const HGSS_ENCOUNTER_LOCATION_IDS: ReadonlySet<number> = new Set([
  126, 127, 128, 129, 130, 132, 133, 135, 136, 137, 138, 139, 140, 141, 143, 144, 145, 146, 149,
  150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168,
  169, 170, 172, 173, 174, 175, 176, 177, 178, 179, 180, 181, 182, 183, 184, 185, 186, 187, 188,
  189, 190, 191, 192, 193, 194, 195, 196, 197, 198, 199, 200, 202, 203, 204, 205, 206, 207, 209,
  210, 211, 214, 216, 217, 218, 219, 220, 221, 222, 223, 224, 227, 228, 234,
]);

const B2W2_ENCOUNTER_LOCATION_IDS: ReadonlySet<number> = new Set([
  6, 8, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 37,
  38, 39, 40, 42, 46, 53, 54, 56, 57, 61, 63, 65, 67, 68, 70, 71, 72, 74, 79, 85, 86, 87, 88, 89,
  91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 105, 107, 109, 117, 118, 119, 124, 125,
  126, 127, 128, 129, 130, 131, 132, 133, 134, 136, 137, 141, 145, 146, 147, 148, 149, 150, 151,
  152,
]);

const ENCOUNTER_IDS_BY_NAMESPACE: Readonly<Record<string, ReadonlySet<number>>> = {
  "": SINNOH_ENCOUNTER_LOCATION_IDS,
  frlg: FRLG_ENCOUNTER_LOCATION_IDS,
  hoenn: HOENN_ENCOUNTER_LOCATION_IDS,
  hgss: HGSS_ENCOUNTER_LOCATION_IDS,
  b2w2: B2W2_ENCOUNTER_LOCATION_IDS,
};

const CANONICAL_LOC_RE = /^(?:([a-z0-9_-]+):)?loc:(\d+)$/;

export function hasWildEncounterAreaKey(areaKey: string | null | undefined): boolean {
  if (!areaKey) return false;
  const match = CANONICAL_LOC_RE.exec(areaKey);
  if (!match) return false;
  const ns = match[1] ?? "";
  const idPart = match[2];
  if (!idPart) return false;
  if (!Object.hasOwn(ENCOUNTER_IDS_BY_NAMESPACE, ns)) return false;
  const ids = ENCOUNTER_IDS_BY_NAMESPACE[ns];
  if (!ids) return false;
  return ids.has(Number.parseInt(idPart, 10));
}
