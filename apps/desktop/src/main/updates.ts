import type { UpdateCheckResult } from "@lockin/domain";
import { Result, Schema } from "effect";

export const GITHUB_RELEASES_OWNER = "LutzLuca";
export const GITHUB_RELEASES_REPO = "lockin";
export const GITHUB_LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_RELEASES_OWNER}/${GITHUB_RELEASES_REPO}/releases/latest`;
export const GITHUB_RELEASES_PAGE_PREFIX = `https://github.com/${GITHUB_RELEASES_OWNER}/${GITHUB_RELEASES_REPO}/releases`;

const UPDATE_CHECK_TIMEOUT_MS = 10_000;

const GitHubLatestReleaseSchema = Schema.Struct({
  tag_name: Schema.String,
  html_url: Schema.String,
  draft: Schema.Boolean,
  prerelease: Schema.Boolean,
  published_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const decodeLatestRelease = Schema.decodeUnknownResult(GitHubLatestReleaseSchema);

const SEMVER_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseSemVer(raw: string): {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly isPrerelease: boolean;
  readonly normalized: string;
} | null {
  const trimmed = raw.trim();
  const match = SEMVER_PATTERN.exec(trimmed);
  if (!match) return null;
  const major = Number.parseInt(match[1] ?? "", 10);
  const minor = Number.parseInt(match[2] ?? "", 10);
  const patch = Number.parseInt(match[3] ?? "", 10);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  const withoutPrefix = trimmed.startsWith("v") ? trimmed.slice(1) : trimmed;
  const isPrerelease = withoutPrefix.includes("-");
  return {
    major,
    minor,
    patch,
    isPrerelease,
    normalized: `${major}.${minor}.${patch}`,
  };
}

export function isNewerReleaseVersion(currentVersion: string, candidateTag: string): boolean {
  const current = parseSemVer(currentVersion);
  const candidate = parseSemVer(candidateTag);
  if (!current || !candidate) return false;
  if (candidate.isPrerelease) return false;
  if (candidate.major !== current.major) return candidate.major > current.major;
  if (candidate.minor !== current.minor) return candidate.minor > current.minor;
  if (candidate.patch !== current.patch) return candidate.patch > current.patch;
  return current.isPrerelease;
}

export function validateReleaseUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") {
      return null;
    }
    const expectedPrefix = `/${GITHUB_RELEASES_OWNER}/${GITHUB_RELEASES_REPO}/releases`;
    if (parsed.pathname !== expectedPrefix && !parsed.pathname.startsWith(`${expectedPrefix}/`)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function checkForGitHubUpdate(
  currentVersion: string,
  fetchImpl: typeof fetch = fetch,
  nowMs = Date.now(),
): Promise<UpdateCheckResult> {
  try {
    const response = await fetchImpl(GITHUB_LATEST_RELEASE_API_URL, {
      method: "GET",
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `Lockin/${currentVersion}`,
      },
      signal: AbortSignal.timeout(UPDATE_CHECK_TIMEOUT_MS),
    });

    if (response.status === 404) {
      return {
        status: "up_to_date",
        currentVersion,
        latestVersion: null,
        releaseUrl: null,
        publishedAt: null,
        checkedAtMs: nowMs,
        errorMessage: null,
      };
    }

    if (!response.ok) {
      return {
        status: "unavailable",
        currentVersion,
        latestVersion: null,
        releaseUrl: null,
        publishedAt: null,
        checkedAtMs: nowMs,
        errorMessage: `Update check failed (HTTP ${response.status}).`,
      };
    }

    const decoded = decodeLatestRelease(await response.json());
    if (Result.isFailure(decoded)) {
      return {
        status: "unavailable",
        currentVersion,
        latestVersion: null,
        releaseUrl: null,
        publishedAt: null,
        checkedAtMs: nowMs,
        errorMessage: "Received an invalid release response from GitHub.",
      };
    }

    const release = decoded.success;
    const parsedTag = parseSemVer(release.tag_name);
    const verifiedUrl = validateReleaseUrl(release.html_url);

    if (release.draft || release.prerelease || !parsedTag) {
      return {
        status: "up_to_date",
        currentVersion,
        latestVersion: parsedTag?.normalized ?? null,
        releaseUrl: verifiedUrl,
        publishedAt: release.published_at ?? null,
        checkedAtMs: nowMs,
        errorMessage: null,
      };
    }

    if (isNewerReleaseVersion(currentVersion, release.tag_name) && verifiedUrl) {
      return {
        status: "update_available",
        currentVersion,
        latestVersion: parsedTag.normalized,
        releaseUrl: verifiedUrl,
        publishedAt: release.published_at ?? null,
        checkedAtMs: nowMs,
        errorMessage: null,
      };
    }

    return {
      status: "up_to_date",
      currentVersion,
      latestVersion: parsedTag.normalized,
      releaseUrl: verifiedUrl,
      publishedAt: release.published_at ?? null,
      checkedAtMs: nowMs,
      errorMessage: null,
    };
  } catch (err: unknown) {
    return {
      status: "unavailable",
      currentVersion,
      latestVersion: null,
      releaseUrl: null,
      publishedAt: null,
      checkedAtMs: nowMs,
      errorMessage: err instanceof Error ? err.message : "Could not reach GitHub Releases.",
    };
  }
}
