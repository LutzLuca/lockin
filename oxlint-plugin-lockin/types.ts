export interface AstNode {
  readonly type: string;
  readonly [key: string]: unknown;
}

export interface CommentNode {
  readonly type: "Line" | "Block";
  readonly value: string;
  readonly loc?: {
    readonly start: { readonly line: number; readonly column: number };
    readonly end: { readonly line: number; readonly column: number };
  };
}

export interface ReportDescriptor {
  readonly node?: AstNode;
  readonly loc?: CommentNode["loc"];
  readonly message: string;
}

export interface RuleSourceCode {
  readonly getAllComments?: () => readonly CommentNode[];
}

export interface RuleContext {
  readonly filename?: string;
  readonly sourceCode?: RuleSourceCode;
  readonly report: (descriptor: ReportDescriptor) => void;
}

export type RuleVisitor = Readonly<Record<string, (node: AstNode) => void>>;

export interface LockinLintRule {
  readonly meta: {
    readonly type: "problem" | "suggestion" | "layout";
    readonly docs: {
      readonly description: string;
    };
    readonly schema: readonly unknown[];
  };
  readonly create: (context: RuleContext) => RuleVisitor;
}

export interface LockinLintPlugin {
  readonly meta: {
    readonly name: string;
  };
  readonly rules: Readonly<Record<string, LockinLintRule>>;
}

export function isAstNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof (value as { readonly type?: unknown }).type === "string"
  );
}

export function getTemplateElementText(node: AstNode): string | null {
  const val = node.value;
  if (typeof val !== "object" || val === null) return null;
  if ("cooked" in val && typeof val.cooked === "string") return val.cooked;
  if ("raw" in val && typeof val.raw === "string") return val.raw;
  return null;
}

export function walkAst(node: AstNode, visit: (current: AstNode) => boolean | void): void {
  if (visit(node) === false) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range" || key === "tokens") continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isAstNode(item)) {
          walkAst(item, visit);
        }
      }
    } else if (isAstNode(value)) {
      walkAst(value, visit);
    }
  }
}
