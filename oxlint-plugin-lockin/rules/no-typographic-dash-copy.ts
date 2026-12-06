import { getTemplateElementText, type AstNode, type LockinLintRule } from "../types.ts";

const DASH_RE = /[\u2013\u2014]/u;

export const noTypographicDashCopy: LockinLintRule = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow em-dash (—) and en-dash (–) characters in renderer UI copy.",
    },
    schema: [],
  },
  create(context) {
    const check = (node: AstNode, text: unknown) => {
      if (typeof text !== "string") return;
      const match = DASH_RE.exec(text);
      if (!match) return;
      const label = match[0] === "\u2014" ? "em-dash (—)" : "en-dash (–)";
      context.report({
        node,
        message: `Avoid ${label} in UI copy; use a plain hyphen (-), comma, or colon instead.`,
      });
    };

    return {
      JSXText(node) {
        check(node, node.value);
      },
      Literal(node) {
        if (typeof node.value === "string") {
          check(node, node.value);
        }
      },
      TemplateElement(node) {
        check(node, getTemplateElementText(node));
      },
    };
  },
};
