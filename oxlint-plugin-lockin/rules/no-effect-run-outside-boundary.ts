import { isAstNode, type AstNode, type LockinLintRule } from "../types.ts";

const RUN_METHODS = new Set([
  "runPromise",
  "runPromiseExit",
  "runSync",
  "runSyncExit",
  "runFork",
  "runCallback",
]);

export const noEffectRunOutsideBoundary: LockinLintRule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Keep Effect.run* execution at process/adapter boundaries instead of running Effects deep inside internal modules.",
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
          typeof prop.name === "string" &&
          RUN_METHODS.has(prop.name)
        ) {
          context.report({
            node,
            message: `Avoid Effect.${prop.name}(...) outside explicit adapter boundaries; return an Effect and execute at the boundary.`,
          });
        }
      },
    };
  },
};
