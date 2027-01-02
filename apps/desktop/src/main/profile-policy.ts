import type { AreaChoice, MemoryProfileId } from "@lockin/domain";

export interface ProfilePolicy {
  readonly areaKeyNamespace: string | null;
  readonly isTrackableLocationId: (locationId: number) => boolean;
  readonly isHealingBerryItem: (itemId: number) => boolean;
  readonly isE4GauntletActive: (bossProgressMask: number) => boolean;
}

const isDefaultTrackableLocationId = (locationId: number): boolean =>
  locationId > 0 && locationId < 2000;

const FRLG_POLICY: ProfilePolicy = {
  areaKeyNamespace: "frlg",
  isTrackableLocationId: (locationId) => locationId >= 0x58 && locationId <= 0xc4,
  isHealingBerryItem: (itemId) => itemId >= 133 && itemId <= 147,
  // Lorelei (bit 7) defeated and Champion/Game Clear (bit 11) not yet set.
  isE4GauntletActive: (mask) => ((mask >>> 7) & 1) === 1 && ((mask >>> 11) & 1) === 0,
};

const EMERALD_POLICY: ProfilePolicy = {
  areaKeyNamespace: "hoenn",
  isTrackableLocationId: (locationId) =>
    (locationId >= 0x00 && locationId <= 0x56) || (locationId >= 0xc5 && locationId <= 0xd4),
  isHealingBerryItem: (itemId) => itemId >= 133 && itemId <= 147,
  // Sidney (bit 9) defeated and Champion Wallace/Game Clear (bit 13) not yet set.
  isE4GauntletActive: (mask) => ((mask >>> 9) & 1) === 1 && ((mask >>> 13) & 1) === 0,
};

const HGSS_POLICY: ProfilePolicy = {
  areaKeyNamespace: "hgss",
  isTrackableLocationId: (id) =>
    (id >= 126 && id <= 234 && id !== 171 && id !== 233) ||
    [6, 15, 55, 80, 81, 111, 112, 113, 114, 115, 116, 118, 121].includes(id),
  isHealingBerryItem: (id) => id >= 149 && id <= 163,
  isE4GauntletActive: (mask) => (mask & 1) !== 0 && (mask & 16) === 0,
};

const PLATINUM_POLICY: ProfilePolicy = {
  areaKeyNamespace: null,
  isTrackableLocationId: isDefaultTrackableLocationId,
  isHealingBerryItem: (itemId) => itemId >= 149 && itemId <= 163,
  // Aaron (bit 14) defeated and Champion Cynthia/Game Clear (bit 18) not yet set.
  isE4GauntletActive: (mask) => ((mask >>> 14) & 1) === 1 && ((mask >>> 18) & 1) === 0,
};

const BLACK2_POLICY: ProfilePolicy = {
  areaKeyNamespace: "b2w2",
  isTrackableLocationId: isDefaultTrackableLocationId,
  isHealingBerryItem: (itemId) => itemId >= 149 && itemId <= 163,
  isE4GauntletActive: (mask) => (mask & 15) !== 0 && (mask & 16) === 0,
};

export const PROFILE_POLICIES: Readonly<Record<MemoryProfileId, ProfilePolicy>> = {
  ired_rev0: BLACK2_POLICY,
  ireo_rev0: BLACK2_POLICY,
  cpud_rev0: PLATINUM_POLICY,
  cpue_rev0: PLATINUM_POLICY,
  ipke_rev0: HGSS_POLICY,
  ipkd_rev0: HGSS_POLICY,
  ipge_rev0: HGSS_POLICY,
  ipgd_rev0: HGSS_POLICY,
  bpre_rev0: FRLG_POLICY,
  bprd_rev0: FRLG_POLICY,
  bpgd_rev0: FRLG_POLICY,
  bped_rev0: EMERALD_POLICY,
  bpee_rev0: EMERALD_POLICY,
};

const POLICY_BY_LOC_PREFIX = new Map<string, ProfilePolicy>(
  Object.values(PROFILE_POLICIES).map((policy) => [
    policy.areaKeyNamespace ? `${policy.areaKeyNamespace}:loc:` : "loc:",
    policy,
  ]),
);

export function getAreaKeyNamespace(profileId?: MemoryProfileId | null): string | null {
  return profileId ? PROFILE_POLICIES[profileId].areaKeyNamespace : null;
}

function getAreaKeyPrefix(profileId?: MemoryProfileId | null): string {
  const ns = getAreaKeyNamespace(profileId);
  return ns ? `${ns}:loc:` : "loc:";
}

export function isE4GauntletActive(
  profileId?: MemoryProfileId | null,
  bossProgressMask?: number | null,
): boolean {
  if (!profileId || typeof bossProgressMask !== "number" || bossProgressMask <= 0) {
    return false;
  }
  return PROFILE_POLICIES[profileId].isE4GauntletActive(bossProgressMask);
}

export function isTrackableLocationId(
  locationId: number,
  profileId?: MemoryProfileId | null,
): boolean {
  return profileId
    ? PROFILE_POLICIES[profileId].isTrackableLocationId(locationId)
    : isDefaultTrackableLocationId(locationId);
}

export function isTrackableLocationIdForPrefix(
  locationId: number,
  locPrefix: string,
  fallback: (locId: number) => boolean,
): boolean {
  const policy = POLICY_BY_LOC_PREFIX.get(locPrefix);
  if (policy) {
    return policy.isTrackableLocationId(locationId);
  }
  return fallback(locationId);
}

export function isHealingBerryItem(itemId: number, profileId?: MemoryProfileId | null): boolean {
  return profileId ? PROFILE_POLICIES[profileId].isHealingBerryItem(itemId) : false;
}

export function resolveProfileAreaName(
  profile: { readonly profileId: MemoryProfileId; readonly locations: readonly string[] } | null,
  areaKey: string,
): string | null {
  if (!profile) return null;
  const expectedPrefix = getAreaKeyPrefix(profile.profileId);
  if (!areaKey.startsWith(expectedPrefix)) return null;
  const locId = Number.parseInt(areaKey.slice(expectedPrefix.length), 10);
  if (!Number.isInteger(locId) || locId < 0) return null;
  const label = profile.locations[locId];
  return label && label.length > 0 ? label : null;
}

export function buildProfileKnownAreas(
  profile: { readonly profileId: MemoryProfileId; readonly locations: readonly string[] } | null,
): readonly AreaChoice[] {
  if (!profile) return [];
  const policy = PROFILE_POLICIES[profile.profileId];
  const prefix = getAreaKeyPrefix(profile.profileId);
  const areas: AreaChoice[] = [];
  for (let locId = 0; locId < profile.locations.length; locId++) {
    if (!policy.isTrackableLocationId(locId)) continue;
    const label = profile.locations[locId]?.trim();
    if (!label || label === "-") continue;
    areas.push({ areaKey: `${prefix}${locId}`, areaName: label });
  }
  return areas;
}
