import type { ExhaustLayout } from "./exhaust";
import type { HydraulicsLayout } from "./hydraulics";
import type { ElectricalLayout } from "./electrical";
import type { AcDrainLayout } from "./acDrain";
import type { ElectricalPlan } from "./electricalPlan";

export type MachineType = "lavadora" | "secadora" | "stack";

export interface CatalogMachine {
  id: string;
  brand: string;
  model: string;
  type: MachineType;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  breakerLavadoraA?: number;
  breakerSecadoraA?: number;
  cableMm2?: string;
  exhaustDiameterMm?: number;
  // Altura da saída de exaustão traseira da secadora, do piso (mm).
  exhaustHeightMm?: number;
  drainInch?: string;
  drainLpm?: number;
  weightKg?: number;
  /** base de concreto ou suporte embaixo da máquina (mm acima do piso); vence a regra do peso */
  concreteBaseMm?: number;
  /** a base é um pedestal de drywall (máquina num nicho da parede) */
  baseDrywall?: boolean;
  // Capacidade de lavagem (kg): liga a máquina às faixas do ROI/Conectividade.
  capacityKg?: number;
  /** stack com secadora de outro tamanho (LG Titan: 13,6 kg); padrão = capacityKg */
  dryerCapacityKg?: number;
  // --- Resumo de instalação do fabricante (pasta maq) ---
  /** tomada industrial da própria máquina (ex. "Steck 3P+T"); sem ela, padrão Stack */
  plug?: string;
  plugAmperage?: number;
  /** pontos elétrico e de água atrás da máquina, do piso (mm) */
  utilityPointHeightMm?: number;
  /** entradas de água na traseira, da base da máquina (mm) */
  waterInletHeightMm?: number;
  /** dreno direto: tubo rígido da saída traseira até o esgoto, sem mangueira no ladrão */
  directDrain?: boolean;
  /** saída de drenagem traseira, da base da máquina (mm) */
  drainHeightMm?: number;
  /** recuo de segurança na ponta livre da fileira (mm); padrão LATERAL_CLEARANCE_MM (Mamute: 0) */
  lateralClearanceMm?: number;
  /** espaço livre mínimo acima da máquina (mm); padrão CEILING_CLEARANCE_MM */
  topClearanceMm?: number;
  /** duto de exaustão cresce 2" a cada tantos mm de trajeto */
  exhaustStepUpEveryMm?: number;
  powerKw?: number;
}

export interface MachineSelection {
  catalogId: string;
  qty: number;
}

export type TechAccessSide = "left" | "right";

// "back" (padrão): fileira de máquinas contra a parede de fundo (como hoje).
// "side": fileira girada 90°, contra uma parede lateral.
export type LayoutOrientation = "back" | "side";

// Onde fica a vitrine de vidro (a "frente" da loja, com a entrada):
// "front" (padrão) = parede de baixo da planta; "left"/"right" = fileira de
// vidro numa parede lateral, entrada no começo dela (junto da frente) e a
// parede de baixo vira alvenaria.
export type Storefront = "front" | "left" | "right";

// Posição do mobiliário em orientation="side" (a fileira encosta numa parede
// lateral da planta). "near" = no salão, em frente às máquinas (do mesmo lado
// delas); "farTop"/"farBottom" = na parede oposta às máquinas, metade de cima
// ou de baixo da planta.
export type SideSlot = "near" | "farTop" | "farBottom";

// Itens do mobiliário que dá pra ligar/desligar um a um.
export type FurnitureItem = "totem" | "table" | "chairs" | "ac" | "counter" | "pufs";

export interface ProjectState {
  roomWidthMm: number;
  roomDepthMm: number;
  ceilingHeightMm: number;
  orientation: LayoutOrientation;
  machines: MachineSelection[];
  doorEnabled: boolean;
  /** vitrine de vidro (sem valor = "front") */
  storefront?: Storefront;
  techAccessSide: TechAccessSide;
  furnitureEnabled: boolean;
  /** itens do mobiliário desligados (somem da planta, do 3D e das instalações) */
  furnitureOff?: FurnitureItem[];
  totemSide: TechAccessSide;
  tableSide: TechAccessSide;
  chairsSide: TechAccessSide;
  acSide: TechAccessSide;
  // Só valem em orientation="side": em qual parede lateral da planta a
  // fileira encosta, e o encaixe de mesa/cadeiras/AC (tableSide/chairsSide/
  // acSide continuam valendo só em orientation="back").
  machineWall: TechAccessSide;
  tableSlot: SideSlot;
  chairsSlot: SideSlot;
  acSlot: SideSlot;
  // Balcão premium (loja >= 30 m²): lado em "back", encaixe em "side".
  counterSide: TechAccessSide;
  counterSlot: SideSlot;
  acOverrideBTU: number | null;
}

export interface PlacedMachine {
  catalogId: string;
  instanceIndex: number;
  x: number;
  y: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  // Base de concreto embaixo da máquina (0 = direto no piso).
  baseMm: number;
  /** a base é um pedestal de drywall (nicho na parede), não concreto */
  baseDrywall?: boolean;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type DrywallOpening = Rect;

// Parede da planta em que um item encosta as costas: "left"/"right" = x=0 /
// x=roomWidth; "top"/"bottom" = y=0 / y=roomDepth (fachada). O drywall conta
// como a parede do lado das máquinas. O viewer 3D vira o item pra frente.
export type WallSide = "left" | "right" | "top" | "bottom";

export interface FurnitureLayout {
  // null / vazio = item desligado no painel.
  table: Rect | null;
  poufs: Rect[];
  // Pra onde as costas das cadeiras ficam viradas.
  chairsWall: WallSide;
  totem: Rect | null;
  ac: Rect | null;
  acWall: WallSide;
  // Itens da lavanderia premium (área >= 30 m²); null nas demais.
  premium: PremiumLayout | null;
}

export interface PremiumLayout {
  // Balcão alto com banquetas; `counterWall` = parede em que ele encosta as
  // costas. null se não houver espaço livre.
  counter: Rect | null;
  counterWall: WallSide;
  // Caixa que envolve os 3 pufs hexagonais, no meio do salão (null se não couber).
  pufs: Rect | null;
}

export interface Layout {
  orientation: LayoutOrientation;
  // Em orientation="side": parede lateral da planta onde a fileira encosta.
  // Sempre "left" em orientation="back" (não se aplica).
  machineWall: TechAccessSide;
  machines: PlacedMachine[];
  // "y" é a distância até a parede que a fileira encosta. Em orientation="back"
  // isso é uma posição Y de verdade (desenhar como linha HORIZONTAL). Em
  // orientation="side" o motor já girou tudo e esse mesmo valor passa a ser
  // uma distância em X (desenhar como linha VERTICAL), medida a partir da
  // parede `machineWall` — o viewer decide com base em `orientation`.
  drywall: { y: number; openings: DrywallOpening[]; heightMm: number };
  techCorridor: Rect;
  techDoor: Rect;
  // Sempre na fachada (parede de baixo da planta, y = roomDepthMm), nas duas
  // orientações: x/width são a posição real da porta nessa parede.
  frontDoor: Rect | null;
  // Vitrine efetiva (lateral na mesma parede da fileira não vale: "front").
  storefront: Storefront;
  // Entrada na vitrine lateral: x = 0 (esquerda) ou roomWidthMm (direita),
  // width 0, y/height = trecho da porta na parede. null na vitrine da frente.
  sideEntrance: Rect | null;
  furniture: FurnitureLayout | null;
  acSuggestedBTU: number;
  // Área social (salão, sem a área técnica) — base do cálculo de BTU.
  salonAreaM2: number;
  // Exaustão das secadoras até a saída pela parede de trás; null sem secadoras.
  exhaust: ExhaustLayout | null;
  // Água (pressurizador + barramento) e esgoto (canal de resíduos) das
  // lavadoras; null sem lavadoras.
  hydraulics: HydraulicsLayout | null;
  // Elétrica suspensa: eletrocalha, perfilado por máquina, Steck da secadora,
  // 2 tomadas 220 V por máquina e 3 tomadas 127 V dos clientes.
  electrical: ElectricalLayout | null;
  // Dreno do ar-condicionado até a parede de trás; null sem mobiliário (sem AC).
  acDrain: AcDrainLayout | null;
  // Prancha elétrica: iluminação e tomadas, circuitos e QD-01 (img/ele1).
  electricalPlan: ElectricalPlan;
  roomWidthMm: number;
  roomDepthMm: number;
  ceilingHeightMm: number;
}

export type ViolationCode =
  | "NO_MACHINES"
  | "WIDTH_TOO_SMALL"
  | "DEPTH_TOO_SMALL"
  | "CEILING_TOO_LOW"
  | "FURNITURE_WIDTH_TOO_SMALL";

export interface Violation {
  code: ViolationCode;
  message: string;
  field: keyof ProjectState;
  suggestedValueMm: number;
}

export interface LayoutResult {
  layout: Layout | null;
  violations: Violation[];
}
