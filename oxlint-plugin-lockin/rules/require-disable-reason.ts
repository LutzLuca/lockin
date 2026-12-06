import type { LockinLintRule } from "../types.ts";

const OXLINT_DISABLE_RE = /^\s*oxlint-disable(?:-next-line|-line)?\b(.*)$/u;
const TS_SUPPRESS_RE = /^\s*@ts-(?:expect-error|ignore)\b(.*)$/u;

export const requireDisableReason: LockinLintRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require an explicit reason comment on oxlint-disable and TypeScript suppression directives.",
    },
    schema: [],
  },
  create(context) {
    return {
      Program(node) {
        const comments = context.sourceCode?.getAllComments?.() ?? [];
        for (const comment of comments) {
          const firstLine = comment.value.split(/\r?\n/u)[0]?.trim() ?? "";

          const oxMatch = OXLINT_DISABLE_RE.exec(firstLine);
          if (oxMatch) {
            const rest = oxMatch[1] ?? "";
            const sepIndex = rest.indexOf("--");
            const reason = sepIndex >= 0 ? rest.slice(sepIndex + 2).trim() : "";
            if (reason.length < 3) {
              context.report({
                node,
                ...(comment.loc ? { loc: comment.loc } : {}),
                message:
                  'Add a reason after "--" when using oxlint-disable (e.g. // oxlint-disable-next-line rule-name -- why).',
              });
            }
            continue;
          }

          const tsMatch = TS_SUPPRESS_RE.exec(firstLine);
          if (tsMatch) {
            const reason = (tsMatch[1] ?? "").replace(/^[:\-\s]+/u, "").trim();
            if (reason.length < 3) {
              context.report({
                node,
                ...(comment.loc ? { loc: comment.loc } : {}),
                message:
                  "Add a brief explanation after @ts-expect-error / @ts-ignore describing why suppression is required.",
              });
            }
          }
        }
      },
    };
  },
};
