import { isAstNode, type AstNode, type LockinLintRule } from "../types.ts";

export const noEffectPromise: LockinLintRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow Effect.promise(...) in favor of Effect.tryPromise(...) so rejections stay in the typed Fail channel instead of producing Die defects.",
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node: AstNode) {
        const callee = node.callee;
        if (!isAstNode(callee) || callee.type !== "MemberExpression" || callee.computed === true) {
          return;
        }
        const obj = callee.object;
        const prop = callee.property;
        if (
          isAstNode(obj) &&
          obj.type === "Identifier" &&
          obj.name === "Effect" &&
          isAstNode(prop) &&
          prop.type === "Identifier" &&
          prop.name === "promise"
        ) {
          context.report({
            node,
            message:
              "Use Effect.tryPromise(...) instead of Effect.promise(...) so unexpected rejections stay typed in the Fail channel.",
          });
        }
      },
    };
  },
};
