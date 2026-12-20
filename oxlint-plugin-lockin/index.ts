import { noContinuousAnimations } from "./rules/no-continuous-animations.ts";
import { noEffectPromise } from "./rules/no-effect-promise.ts";
import { noEffectRunOutsideBoundary } from "./rules/no-effect-run-outside-boundary.ts";
import { noHooklessUsePrefix } from "./rules/no-hookless-use-prefix.ts";
import { noInlineSchemaCodec } from "./rules/no-inline-schema-codec.ts";
import { noSectionBannerComments } from "./rules/no-section-banner-comments.ts";
import { noSyncSetStateInEffect } from "./rules/no-sync-setstate-in-effect.ts";
import { noThrowInEffectGen } from "./rules/no-throw-in-effect-gen.ts";
import { noTypographicDashCopy } from "./rules/no-typographic-dash-copy.ts";
import { requireDisableReason } from "./rules/require-disable-reason.ts";
import type { LockinLintPlugin } from "./types.ts";

const plugin: LockinLintPlugin = {
  meta: {
    name: "lockin",
  },
  rules: {
    "no-typographic-dash-copy": noTypographicDashCopy,
    "no-continuous-animations": noContinuousAnimations,
    "no-sync-setstate-in-effect": noSyncSetStateInEffect,
    "no-section-banner-comments": noSectionBannerComments,
    "require-disable-reason": requireDisableReason,
    "no-inline-schema-codec": noInlineSchemaCodec,
    "no-hookless-use-prefix": noHooklessUsePrefix,
    "no-effect-promise": noEffectPromise,
    "no-throw-in-effect-gen": noThrowInEffectGen,
    "no-effect-run-outside-boundary": noEffectRunOutsideBoundary,
  },
};

export default plugin;
