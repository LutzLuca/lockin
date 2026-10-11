import { describe, expect, it } from "vitest";
import { formatSlotKey } from "./index.ts";

describe("formatSlotKey", () => {
  it("formats canonical link slot keys", () => {
    expect(formatSlotKey({ areaKey: "hoenn:route_102", kind: "wild", index: 0 })).toBe(
      "hoenn:route_102:wild:0",
    );
  });
});
