import { isAstNode, type AstNode, type LockinLintRule } from "../types.ts";

const CODEC_FACTORY_NAMES = new Set([
  "decodeSync",
  "decodeUnknownSync",
  "decodeOption",
  "decodeUnknownOption",
  "decodeResult",
  "decodeUnknownResult",
  "decodeExit",
  "decodeUnknownExit",
  "decodeEither",
  "decodeUnknownEither",
  "decodeEffect",
  "decodeUnknownEffect",
  "decodePromise",
  "decodeUnknownPromise",
  "encodeSync",
  "encodeUnknownSync",
  "encodeOption",
  "encodeUnknownOption",
  "encodeResult",
  "encodeUnknownResult",
  "encodeExit",
  "encodeUnknownExit",
  "encodeEffect",
  "encodeUnknownEffect",
]);

function getSchemaCodecName(callee: unknown): string | null {
  if (!isAstNode(callee) || callee.type !== "MemberExpression" || callee.computed === true) {
    return null;
  }
  const obj = callee.object;
  const prop = callee.property;
  if (
    !isAstNode(obj) ||
    obj.type !== "Identifier" ||
    obj.name !== "Schema" ||
    !isAstNode(prop) ||
    prop.type !== "Identifier" ||
    typeof prop.name !== "string"
  ) {
    return null;
  }
  return CODEC_FACTORY_NAMES.has(prop.name) ? prop.name : null;
}

export const noInlineSchemaCodec: LockinLintRule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Require Effect Schema decode/encode codecs to be hoisted to module scope instead of compiled inside functions.",
    },
    schema: [],
  },
  create(context) {
    let functionDepth = 0;

    const enterFn = () => {
      functionDepth += 1;
    };
    const exitFn = () => {
      functionDepth = Math.max(0, functionDepth - 1);
    };

    return {
      FunctionDeclaration: enterFn,
      "FunctionDeclaration:exit": exitFn,
      FunctionExpression: enterFn,
      "FunctionExpression:exit": exitFn,
      ArrowFunctionExpression: enterFn,
      "ArrowFunctionExpression:exit": exitFn,
      CallExpression(node: AstNode) {
        if (functionDepth === 0) return;
        const codecName = getSchemaCodecName(node.callee);
        if (!codecName) return;
        context.report({
          node,
          message: `Hoist Schema.${codecName}(...) to module scope instead of compiling the codec on every call.`,
        });
      },
    };
  },
};
