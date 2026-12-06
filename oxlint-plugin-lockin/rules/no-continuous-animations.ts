import {
  getTemplateElementText,
  isAstNode,
  walkAst,
  type AstNode,
  type LockinLintRule,
} from "../types.ts";

const CONTINUOUS_ANIMATION_RE = /\banimate-(pulse|bounce|ping|spin)\b/u;

export const noContinuousAnimations: LockinLintRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow continuous repainting Tailwind animation utilities in JSX className attributes.",
    },
    schema: [],
  },
  create(context) {
    const inspectText = (node: AstNode, text: unknown) => {
      if (typeof text !== "string") return;
      const match = CONTINUOUS_ANIMATION_RE.exec(text);
      if (!match) return;
      context.report({
        node,
        message: `Avoid continuous repainting class "${match[0]}" in Lockin UI (runs alongside emulators in turbo mode).`,
      });
    };

    return {
      JSXAttribute(node) {
        const nameNode = node.name;
        if (!isAstNode(nameNode) || nameNode.type !== "JSXIdentifier") return;
        if (nameNode.name !== "className") return;
        if (!isAstNode(node.value)) return;

        walkAst(node.value, (child) => {
          if (child.type === "Literal" && typeof child.value === "string") {
            inspectText(child, child.value);
          } else if (child.type === "TemplateElement") {
            inspectText(child, getTemplateElementText(child));
          }
        });
      },
    };
  },
};
