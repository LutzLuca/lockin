import { Schema } from "effect";

export const NonEmptyStringSchema = Schema.String.check(Schema.isMinLength(1));

export function intRange(min: number, max: number) {
  return Schema.Int.check(Schema.isGreaterThanOrEqualTo(min), Schema.isLessThanOrEqualTo(max));
}

export function boundedString(max: number) {
  return Schema.String.check(Schema.isMaxLength(max));
}

export function boundedNonEmptyString(max: number) {
  return NonEmptyStringSchema.check(Schema.isMaxLength(max));
}

export function statSpreadSchema(max: number) {
  const stat = intRange(0, max);
  return Schema.Struct({
    hp: stat,
    atk: stat,
    def: stat,
    spa: stat,
    spd: stat,
    spe: stat,
  });
}

export const NullableAreaRefFields = {
  areaKey: Schema.NullOr(Schema.String),
  areaName: Schema.NullOr(Schema.String),
} as const;
