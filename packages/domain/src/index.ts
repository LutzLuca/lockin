export type GameId = "emerald" | "platinum" | "firered";

export type SlotKind =
  | "starter"
  | "wild"
  | "static"
  | "gift"
  | "egg"
  | "fossil"
  | "shiny_standalone";

export interface LinkSlotKey {
  readonly areaKey: string;
  readonly kind: SlotKind;
  readonly index: number;
}

export function formatSlotKey(key: LinkSlotKey): string {
  return `${key.areaKey}:${key.kind}:${key.index}`;
}
