import { describe, expect, it } from "vitest";
import { computeLayout } from "../engine/layout";
import type { CatalogMachine, ProjectState } from "../engine/types";
import { facadeDims } from "./facade";
import { storefrontFrame } from "./storefrontFrame";

const catalog: CatalogMachine[] = [
  { id: "sq-stack", brand: "Speed Queen", model: "Stack", type: "stack", widthMm: 683, depthMm: 794, heightMm: 1986 },
];
const state: ProjectState = {
  roomWidthMm: 5000, roomDepthMm: 6000, orientation: "back", ceilingHeightMm: 2800,
  machines: [{ catalogId: "sq-stack", qty: 3 }], doorEnabled: true, techAccessSide: "right", furnitureEnabled: true,
  totemSide: "left", tableSide: "left", chairsSide: "left", acSide: "left", machineWall: "left",
  tableSlot: "farTop", chairsSlot: "farTop", acSlot: "farBottom", counterSide: "right", counterSlot: "farBottom", acOverrideBTU: null,
};
const layoutOf = (p: Partial<ProjectState> = {}) => computeLayout({ ...state, ...p }, catalog).layout!;

describe("storefrontFrame", () => {
  it("frente: identidade", () => {
    const f = storefrontFrame(layoutOf());
    expect(f.toWorld(1, 2)).toEqual([1, 2]);
    expect(f.rotationY).toBe(0);
  });

  it("vitrine à esquerda: a porta de vidro cai na parede esquerda (x≈0), na altura da entrada", () => {
    const layout = layoutOf({ storefront: "left" });
    const f = storefrontFrame(layout);
    const d = facadeDims(f.local);
    const [x, z] = f.toWorld((d.door.x0 + d.door.x1) / 2, d.wallZ);
    expect(x).toBeCloseTo(0, 5);
    const se = layout.sideEntrance!;
    expect(z).toBeCloseTo((se.y + se.height / 2) / 1000, 5);
  });

  it("vitrine à direita: porta na parede direita (x≈largura)", () => {
    const layout = layoutOf({ storefront: "right" });
    const f = storefrontFrame(layout);
    const d = facadeDims(f.local);
    const [x, z] = f.toWorld((d.door.x0 + d.door.x1) / 2, d.wallZ);
    expect(x).toBeCloseTo(5, 5);
    const se = layout.sideEntrance!;
    expect(z).toBeCloseTo((se.y + se.height / 2) / 1000, 5);
  });

  it("toLocal desfaz toWorld", () => {
    for (const s of ["left", "right"] as const) {
      const f = storefrontFrame(layoutOf({ storefront: s }));
      const [x, z] = f.toWorld(1.2, 3.4);
      const [lx, , lz] = f.toLocal([x, 1, z]);
      expect(lx).toBeCloseTo(1.2, 5);
      expect(lz).toBeCloseTo(3.4, 5);
    }
  });

  it("com a fileira no fundo, o vidro lateral não cobre a área técnica", () => {
    const layout = layoutOf({ storefront: "left" });
    const f = storefrontFrame(layout);
    const d = facadeDims(f.local);
    const [, zStart] = f.toWorld(d.opening.x0, d.wallZ);
    expect(zStart).toBeGreaterThan(layout.drywall.y / 1000);
  });
});

describe("storefrontFrame bate com o giro do three.js (group position + rotation)", () => {
  it("cada ponto local vai pro mesmo lugar que toWorld", async () => {
    const { Object3D, Vector3 } = await import("three");
    for (const s of ["left", "right"] as const) {
      const f = storefrontFrame(layoutOf({ storefront: s }));
      const g = new Object3D();
      g.position.set(...f.position);
      g.rotation.set(0, f.rotationY, 0);
      g.updateMatrixWorld(true);
      for (const [x, z] of [[0, 0], [1.5, 4.2], [6, 5]] as const) {
        const v = new Vector3(x, 1, z).applyMatrix4(g.matrixWorld);
        const [wx, wz] = f.toWorld(x, z);
        expect(v.x).toBeCloseTo(wx, 6);
        expect(v.z).toBeCloseTo(wz, 6);
      }
    }
  });
});
