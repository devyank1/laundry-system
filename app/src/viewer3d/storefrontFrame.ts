import type { Layout } from "../engine/types";

const M = (mm: number) => mm / 1000;

// Vitrine lateral no 3D: a fachada (vidro, porta, marquise, letreiro), o
// tapete da entrada, a inauguração e a "Visão do cliente" são montados num
// layout "local" em que a vitrine é a frente (parede de baixo), e depois
// girados pra parede lateral. Na vitrine da frente é tudo identidade.
//   esquerda: local (x', z') → mundo (x = W - z', z = x')
//   direita:  local (x', z') → mundo (x = z',     z = D - x')
export interface StorefrontFrame {
  local: Layout;
  position: [number, number, number];
  rotationY: number;
  toWorld: (x: number, z: number) => [number, number];
  toLocal: (p: [number, number, number]) => [number, number, number];
}

export function storefrontFrame(layout: Layout): StorefrontFrame {
  const W = M(layout.roomWidthMm);
  const D = M(layout.roomDepthMm);
  if (layout.storefront === "front") {
    return { local: layout, position: [0, 0, 0], rotationY: 0, toWorld: (x, z) => [x, z], toLocal: (p) => p };
  }
  const left = layout.storefront === "left";
  const se = layout.sideEntrance;
  // Fileira no fundo: a área técnica fica no começo (esquerda) ou no fim
  // (direita) da vitrine local. Fileira na outra lateral: nada a esconder.
  const local: Layout = {
    ...layout,
    roomWidthMm: layout.roomDepthMm,
    roomDepthMm: layout.roomWidthMm,
    orientation: layout.orientation === "back" ? "side" : "back",
    machineWall: left ? "left" : "right",
    frontDoor: se
      ? { x: left ? se.y : layout.roomDepthMm - se.y - se.height, y: layout.roomWidthMm, width: se.height, height: 0 }
      : null,
    storefront: "front",
    sideEntrance: null,
  };
  return left
    ? {
        local,
        position: [W, 0, 0],
        rotationY: -Math.PI / 2,
        toWorld: (x, z) => [W - z, x],
        toLocal: ([x, y, z]) => [z, y, W - x],
      }
    : {
        local,
        position: [0, 0, D],
        rotationY: Math.PI / 2,
        toWorld: (x, z) => [z, D - x],
        toLocal: ([x, y, z]) => [D - z, y, x],
      };
}
