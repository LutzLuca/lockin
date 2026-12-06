import { isAstNode, walkAst, type AstNode, type LockinLintRule } from "../types.ts";

const HOOK_NAME_RE = /^use[A-Z][A-Za-z0-9_]*$/u;

function isHookCall(node: AstNode): boolean {
  if (node.type !== "CallExpression") return false;
  const callee = node.callee;
  if (!isAstNode(callee)) return false;
  if (callee.type === "Identifier" && typeof callee.name === "string") {
    return HOOK_NAME_RE.test(callee.name);
  }
  if (
    callee.type === "MemberExpression" &&
    callee.computed !== true &&
    isAstNode(callee.property) &&
    callee.property.type === "Identifier" &&
    typeof callee.property.name === "string"
  ) {
    return HOOK_NAME_RE.test(callee.property.name);
  }
  return false;
}

function bodyCallsAnyHook(body: AstNode): boolean {
  let found = false;
  walkAst(body, (child) => {
    if (found) return false;
    if (isHookCall(child)) {
      found = true;
      return false;
    }
    return undefined;
  });
  return found;
}

export const noHooklessUsePrefix: LockinLintRule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Disallow naming plain non-hook functions with a React use* prefix in renderer code.",
    },
    schema: [],
  },
  create(context) {
    const check = (reportNode: AstNode, name: string, body: unknown) => {
      if (!HOOK_NAME_RE.test(name) || !isAstNode(body)) return;
      if (!bodyCallsAnyHook(body)) {
        context.report({
          node: reportNode,
          message: `Function "${name}" uses a React hook prefix ("use*") without calling any hook; rename it as a regular helper.`,
        });
      }
    };

    return {
      FunctionDeclaration(node) {
        if (
          isAstNode(node.id) &&
          node.id.type === "Identifier" &&
          typeof node.id.name === "string"
        ) {
          check(node.id, node.id.name, node.body);
        }
      },
      VariableDeclarator(node) {
        if (
          !isAstNode(node.id) ||
          node.id.type !== "Identifier" ||
          typeof node.id.name !== "string"
        ) {
          return;
        }
        const init = node.init;
        if (
          isAstNode(init) &&
          (init.type === "ArrowFunctionExpression" || init.type === "FunctionExpression")
        ) {
          check(node.id, node.id.name, init.body);
        }
      },
    };
  },
};
