export type DecodeDiagnosticSource =
  | "save_party"
  | "battle_player"
  | "battle_enemy"
  | "pc_box"
  | "pc_box_names";

export type DecodeDiagnosticReason =
  | "bad_length"
  | "bad_header"
  | "bad_flags"
  | "bad_checksum"
  | "bad_fields"
  | "bad_text"
  | "bad_tail"
  | "in_place_plaintext_fallback";

export interface DecodeDiagnostic {
  readonly source: DecodeDiagnosticSource;
  readonly box?: number;
  readonly slot?: number;
  readonly reason: DecodeDiagnosticReason;
}

export interface DecodeContext {
  readonly source: DecodeDiagnosticSource;
  readonly box?: number;
  readonly slot?: number;
  readonly onDiagnostic?: ((diag: DecodeDiagnostic) => void) | undefined;
}

export function reportDecodeDiagnostic(
  ctx: DecodeContext | undefined,
  reason: DecodeDiagnosticReason,
): void {
  if (!ctx?.onDiagnostic) return;
  ctx.onDiagnostic({
    source: ctx.source,
    ...(ctx.box !== undefined ? { box: ctx.box } : {}),
    ...(ctx.slot !== undefined ? { slot: ctx.slot } : {}),
    reason,
  });
}

export function countBadgeBits(mask: number): number {
  let value = mask & 0xffff;
  let count = 0;
  while (value !== 0) {
    count += value & 1;
    value >>>= 1;
  }
  return count;
}
