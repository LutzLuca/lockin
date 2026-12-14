import { describe, expect, it } from "vitest";
import {
  checkForGitHubUpdate,
  isNewerReleaseVersion,
  parseSemVer,
  validateReleaseUrl,
} from "./updates.ts";

const newerReleaseFetch: typeof fetch = () =>
  Promise.resolve(
    new Response(
      JSON.stringify({
        tag_name: "v0.2.0",
        html_url: "https://github.com/LutzLuca/lockin/releases/tag/v0.2.0",
        draft: false,
        prerelease: false,
        published_at: "2026-12-15T00:00:00Z",
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    ),
  );

const notFoundFetch: typeof fetch = () => Promise.resolve(new Response(null, { status: 404 }));

const offlineFetch: typeof fetch = () => Promise.reject(new Error("offline"));

describe("GitHub Releases update checker", () => {
  it("parses and compares SemVer release versions accurately", () => {
    expect(parseSemVer("v0.2.0")).toMatchObject({
      major: 0,
      minor: 2,
      patch: 0,
      isPrerelease: false,
      normalized: "0.2.0",
    });
    expect(parseSemVer("not-a-version")).toBeNull();

    expect(isNewerReleaseVersion("0.1.0", "v0.1.1")).toBe(true);
    expect(isNewerReleaseVersion("0.1.0", "v0.2.0")).toBe(true);
    expect(isNewerReleaseVersion("0.1.0", "v1.0.0")).toBe(true);
    expect(isNewerReleaseVersion("0.1.0", "v0.1.0")).toBe(false);
    expect(isNewerReleaseVersion("0.2.0", "v0.1.9")).toBe(false);
    expect(isNewerReleaseVersion("0.1.0", "v0.2.0-beta.1")).toBe(false);
    expect(isNewerReleaseVersion("0.1.0-preview", "v0.1.0")).toBe(true);
  });

  it("validates release URLs strictly against LutzLuca/lockin releases", () => {
    expect(validateReleaseUrl("https://github.com/LutzLuca/lockin/releases/tag/v0.2.0")).toBe(
      "https://github.com/LutzLuca/lockin/releases/tag/v0.2.0",
    );
    expect(validateReleaseUrl("https://github.com/someone/else/releases/tag/v0.2.0")).toBeNull();
    expect(validateReleaseUrl("http://github.com/LutzLuca/lockin/releases/tag/v0.2.0")).toBeNull();
    expect(validateReleaseUrl("javascript:alert(1)")).toBeNull();
  });

  it("reports available updates, up-to-date states, and network failures gracefully", async () => {
    const newer = await checkForGitHubUpdate("0.1.0", newerReleaseFetch, 1000);
    expect(newer).toEqual({
      status: "update_available",
      currentVersion: "0.1.0",
      latestVersion: "0.2.0",
      releaseUrl: "https://github.com/LutzLuca/lockin/releases/tag/v0.2.0",
      publishedAt: "2026-12-15T00:00:00Z",
      checkedAtMs: 1000,
      errorMessage: null,
    });

    const noneYet = await checkForGitHubUpdate("0.1.0", notFoundFetch, 2000);
    expect(noneYet.status).toBe("up_to_date");

    const failed = await checkForGitHubUpdate("0.1.0", offlineFetch, 3000);
    expect(failed.status).toBe("unavailable");
    expect(failed.errorMessage).toContain("offline");
  });
});
