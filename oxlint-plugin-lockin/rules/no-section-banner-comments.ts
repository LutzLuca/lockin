import type { LockinLintRule } from "../types.ts";

const BANNER_LINE_RE = /^\s*(?:[-=~─━]{3,}|[─━]{3,})|(?:[-=~─━]{4,})/u;

export const noSectionBannerComments: LockinLintRule = {
  meta: {
    type: "layout",
    docs: {
      description: "Disallow decorative ASCII section-separator banner comments.",
    },
    schema: [],
  },
  create(context) {
    return {
      Program(node) {
        const comments = context.sourceCode?.getAllComments?.() ?? [];
        for (const comment of comments) {
          const lines = comment.value.split(/\r?\n/u);
          const isBanner = lines.some((line) => {
            const trimmed = line.replace(/^\s*\*\s?/u, "").trim();
            if (trimmed.startsWith("-- ")) return false;
            return BANNER_LINE_RE.test(trimmed);
          });
          if (isBanner) {
            context.report({
              node,
              ...(comment.loc ? { loc: comment.loc } : {}),
              message: "Avoid decorative section-separator banner comments.",
            });
          }
        }
      },
    };
  },
};
