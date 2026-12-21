import { isAstNode, walkAst, type AstNode, type LockinLintRule } from "../types.ts";

const FUNCTION_NODE_TYPES = new Set([
  "FunctionExpression",
  "ArrowFunctionExpression",
  "FunctionDeclaration",
]);

function isEffectGenCall(node: AstNode): boolean {
  const callee = node.callee;
  if (!isAstNode(callee) || callee.type !== "MemberExpression" || callee.computed === true) {
    return false;
  }
  const obj = callee.object;
  const prop = callee.property;
  return (
    isAstNode(obj) &&
    obj.type === "Identifier" &&
    obj.name === "Effect" &&
    isAstNode(prop) &&
    prop.type === "Identifier" &&
    prop.name === "gen"
  );
}

export const noThrowInEffectGen: LockinLintRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow direct throw statements and try/catch blocks inside Effect.gen generator bodies; return typed Effect failures or use Effect.try/catch instead.",
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node: AstNode) {
        if (!isEffectGenCall(node) || !Array.isArray(node.arguments)) return;
        const genFn: unknown = node.arguments.find(
          (arg) => isAstNode(arg) && arg.type === "FunctionExpression" && arg.generator === true,
        );
        if (!isAstNode(genFn) || !isAstNode(genFn.body)) return;

        walkAst(genFn.body, (child) => {
          if (FUNCTION_NODE_TYPES.has(child.type)) {
            return false;
          }
          if (child.type === "ThrowStatement") {
            context.report({
              node: child,
              message:
                "Avoid `throw` directly inside Effect.gen; return `yield* new MyTaggedError(...)` or `Effect.fail(...)` instead.",
            });
          } else if (child.type === "TryStatement" && isAstNode(child.handler)) {
            context.report({
              node: child,
              message:
                "Avoid `try/catch` directly inside Effect.gen; use Effect.try, Effect.tryPromise, or Effect.catch* instead.",
            });
          }
          return undefined;
        });
      },
    };
  },
};
