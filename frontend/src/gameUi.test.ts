import { describe, expect, it } from "vitest";
import { hasGameUi, loadGameUi, verifiedGameKeys } from "./gameUi";

describe("verified game UIs are found by folder, not listed in the hub", () => {
  it("finds every games/*/ui/index.tsx", () => {
    expect(verifiedGameKeys()).toEqual(expect.arrayContaining(["dummy-verified"]));
    expect(hasGameUi("dummy-arcade")).toBe(false); // sandboxed games have no hub-side UI
  });
  it("loads a component", async () => {
    expect(typeof (await loadGameUi("dummy-verified"))).toBe("function");
    expect(await loadGameUi("nope")).toBeNull();
  });
});
