import { describe, it, expect } from "vitest";
import { calculatePriceCents, canTransition } from "../src/modules/trips/service.js";

describe("calculatePriceCents", () => {
  it("returns at least minimum fare", () => {
    expect(calculatePriceCents(500, 120, "ultra")).toBeGreaterThanOrEqual(900);
  });
  it("moto is cheaper base than confort for same distance", () => {
    const moto = calculatePriceCents(5000, 900, "moto");
    const confort = calculatePriceCents(5000, 900, "confort");
    expect(moto).toBeLessThan(confort);
  });
});

describe("canTransition", () => {
  it("allows searching_driver -> driver_found", () => {
    expect(canTransition("searching_driver", "driver_found")).toBe(true);
  });
  it("blocks completed -> cancelled", () => {
    expect(canTransition("completed", "cancelled")).toBe(false);
  });
  it("allows in_progress -> completed", () => {
    expect(canTransition("in_progress", "completed")).toBe(true);
  });
});
