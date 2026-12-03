import { describe, expect, it } from "vitest";
import { storefrontGlass } from "./storefront";
import { DRYWALL_THICKNESS_MM } from "./constants";

const base = {
  orientation: "back" as const,
  drywall: { y: 1200, openings: [], heightMm: 2800 },
  roomWidthMm: 5000,
  roomDepthMm: 6000,
};

describe("storefrontGlass", () => {
  it("frente: vidro na fachada inteira, vão da porta", () => {
    expect(
      storefrontGlass({ ...base, storefront: "front", frontDoor: { x: 2050, y: 6000, width: 900, height: 0 }, sideEntrance: null }),
    ).toEqual({ wall: "bottom", from: 0, to: 5000, door: { from: 2050, to: 2950 } });
  });

  it("lateral com fileira no fundo: vidro do começo do salão até o canto da frente", () => {
    expect(
      storefrontGlass({ ...base, storefront: "left", frontDoor: null, sideEntrance: { x: 0, y: 4750, width: 0, height: 900 } }),
    ).toEqual({ wall: "left", from: 1200 + DRYWALL_THICKNESS_MM, to: 6000, door: { from: 4750, to: 5650 } });
  });

  it("lateral sem porta", () => {
    expect(storefrontGlass({ ...base, storefront: "right", frontDoor: null, sideEntrance: null }).door).toBeNull();
  });
});
