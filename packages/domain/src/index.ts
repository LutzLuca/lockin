export * from "./rules.ts";

export function presetNameKey(name: string) {
  return name.trim().normalize("NFC").toLowerCase();
}
export * from "./randomizer.ts";
export * from "./rnqs.ts";
export * from "./core.ts";
export * from "./progression.ts";
export * from "./encounter-areas.ts";
export * from "./timeline.ts";
export * from "./level-cap.ts";
export * from "./room-code.ts";
export * from "./sync.ts";
