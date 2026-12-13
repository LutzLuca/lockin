import { isAstNode, walkAst, type LockinLintRule } from "../types.ts";

const EFFECT_HOOKS = new Set(["useEffect", "useLayoutEffect"]);
const NON_SETTER_GLOBALS = new Set(["setTimeout", "setInterval", "setImmediate"]);
const SET_STATE_NAME_RE = /^set[A-Z][A-Za-z0-9_]*$/u;
const FUNCTION_NODE_TYPES = new Set([
  "FunctionExpression",
  "ArrowFunctionExpression",
  "FunctionDeclaration",
]);

function isEffectCallee(callee: unknown): boolean {
  if (!isAstNode(callee)) return false;
  if (callee.type === "Identifier" && typeof callee.name === "string") {
    return EFFECT_HOOKS.has(callee.name);
  }
  if (
    callee.type === "MemberExpression" &&
    callee.computed !== true &&
    isAstNode(callee.property) &&
    callee.property.type === "Identifier" &&
    typeof callee.property.name === "string"
  ) {
    return EFFECT_HOOKS.has(callee.property.name);
  }
  return false;
}

export const noSyncSetStateInEffect: LockinLintRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow calling React setState setters synchronously inside useEffect or useLayoutEffect bodies.",
    },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isEffectCallee(node.callee)) return;
        const args = node.arguments;
        if (!Array.isArray(args) || args.length === 0) return;
        const callback: unknown = args[0];
        if (!isAstNode(callback) || !FUNCTION_NODE_TYPES.has(callback.type)) return;
        if (callback.async === true) return;
        if (!isAstNode(callback.body)) return;

        walkAst(callback.body, (child) => {
          // Stop descending into nested functions (event listeners, timers, Promise callbacks, cleanups).
          if (FUNCTION_NODE_TYPES.has(child.type)) {
            return false;
          }
          if (
            child.type === "CallExpression" &&
            isAstNode(child.callee) &&
            child.callee.type === "Identifier" &&
            typeof child.callee.name === "string" &&
            !NON_SETTER_GLOBALS.has(child.callee.name) &&
            SET_STATE_NAME_RE.test(child.callee.name)
          ) {
            context.report({
              node: child,
              message: `Avoid calling "${child.callee.name}" synchronously in an effect body; derive state in render or update it from an event/subscription callback.`,
            });
          }
          return undefined;
        });
      },
    };
  },
};
