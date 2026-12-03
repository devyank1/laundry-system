import { DRYWALL_THICKNESS_MM } from "./constants";
import type { Layout } from "./types";

// Onde fica a vitrine de vidro e a porta de entrada, ao longo da parede:
// "bottom" = fachada (x de 0 a roomWidthMm); "left"/"right" = parede lateral
// (y). Na lateral o vidro vai do começo do salão (depois da área técnica, na
// fileira de fundo) até o canto da frente.
export interface StorefrontGlass {
  wall: "bottom" | "left" | "right";
  from: number;
  to: number;
  door: { from: number; to: number } | null;
}

export function storefrontGlass(
  layout: Pick<Layout, "storefront" | "frontDoor" | "sideEntrance" | "orientation" | "drywall" | "roomWidthMm" | "roomDepthMm">,
): StorefrontGlass {
  if (layout.storefront === "front") {
    const fd = layout.frontDoor;
    return { wall: "bottom", from: 0, to: layout.roomWidthMm, door: fd ? { from: fd.x, to: fd.x + fd.width } : null };
  }
  const se = layout.sideEntrance;
  return {
    wall: layout.storefront,
    from: layout.orientation === "back" ? layout.drywall.y + DRYWALL_THICKNESS_MM : 0,
    to: layout.roomDepthMm,
    door: se ? { from: se.y, to: se.y + se.height } : null,
  };
}
