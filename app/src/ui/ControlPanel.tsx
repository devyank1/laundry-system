import { useSyncExternalStore, type ReactNode } from "react";
import { useProjectStore } from "../state/projectStore";
import { getCatalog, subscribeCatalog } from "../catalog/store";
import { useLayout } from "../state/useLayout";
import { AC_SIZES_BTU } from "../engine/constants";
import { LogoUpload } from "./LogoUpload";
import { FacadeControls } from "./FacadeControls";
import { SectionTitle } from "./SectionTitle";
import { IconInfo, IconRuler, IconSofa, IconWasher } from "./icons";
import { isPremium } from "../engine/layout";
import {
  computeMinDepthMm,
  flattenSelection,
  hasFloorFurniture,
  resolveSelection,
  salonMinDepthMm,
} from "../engine/constraints";
import type { FurnitureItem, LayoutOrientation, SideSlot, TechAccessSide } from "../engine/types";

// Rótulos dos encaixes de mobiliário em orientation="side": dependem de qual
// parede lateral da planta recebe as máquinas.
function slotLabels(machineWall: TechAccessSide): Record<SideSlot, string> {
  const near = machineWall === "left" ? "Esquerda" : "Direita";
  const far = machineWall === "left" ? "Direita" : "Esquerda";
  return {
    farTop: `${far} cima`,
    farBottom: `${far} baixo`,
    near: `${near} (perto das máquinas)`,
  };
}

const SLOT_ORDER: SideSlot[] = ["farTop", "farBottom", "near"];

// `show3dOptions`: logo, fachada e iluminação só mudam o 3D; fora da aba 3D
// ficam escondidos pra barra lateral mostrar só o que vale pra tela atual.
export function ControlPanel({ show3dOptions = true }: { show3dOptions?: boolean }) {
  const catalog = useSyncExternalStore(subscribeCatalog, getCatalog);
  const state = useProjectStore();
  const { layout } = useLayout();
  const isSide = state.orientation === "side";
  // Vitrine na parede da fileira não vale (o motor volta pra frente).
  const wanted = state.storefront ?? "front";
  const storefront = wanted !== "front" && isSide && state.machineWall === wanted ? "front" : wanted;
  const labels = slotLabels(state.machineWall);
  // Lavanderia premium (>= 30 m²): ganha o balcão alto com banquetas.
  const premium = isPremium(state);

  function slotSelect(label: string, value: SideSlot, onChange: (slot: SideSlot) => void) {
    return (
      <label>
        {label}
        <select value={value} onChange={(e) => onChange(e.target.value as SideSlot)}>
          {SLOT_ORDER.map((slot) => (
            <option key={slot} value={slot}>
              {labels[slot]}
            </option>
          ))}
        </select>
      </label>
    );
  }

  // Select de lado esquerda/direita (fileira no fundo).
  function sideSelect(
    label: string,
    value: TechAccessSide,
    onChange: (side: TechAccessSide) => void
  ) {
    return (
      <label>
        {label}
        <select value={value} onChange={(e) => onChange(e.target.value as TechAccessSide)}>
          <option value="left">Esquerda</option>
          <option value="right">Direita</option>
        </select>
      </label>
    );
  }

  // Cada móvel com a sua chave liga/desliga no título; desligado, as opções somem.
  const off = state.furnitureOff ?? [];
  const isOn = (item: FurnitureItem) => !off.includes(item);
  const furnitureItems: FurnitureItem[] = ["totem", "table", "chairs", "ac", ...(premium ? (["counter", "pufs"] as const) : [])];
  const onCount = furnitureItems.filter(isOn).length;
  function item(id: FurnitureItem, name: string, children?: ReactNode) {
    const on = isOn(id);
    return (
      <fieldset className={on ? "furn-item" : "furn-item is-off"}>
        <legend className="furn-legend">
          <label className="furn-toggle">
            <span>{name}</span>
            <input type="checkbox" role="switch" aria-label={`Mostrar ${name.toLowerCase()}`} checked={on}
              onChange={() => state.toggleFurnitureItem(id)} />
          </label>
        </legend>
        {on && children}
      </fieldset>
    );
  }

  // Sem móvel no chão o salão vira só passagem: dá pra encolher a loja.
  const trafficOnly = !hasFloorFurniture(state);
  const acrossMm = isSide ? state.roomWidthMm : state.roomDepthMm;
  const minAcrossMm = computeMinDepthMm(
    flattenSelection(resolveSelection(state.machines, catalog)),
    salonMinDepthMm(state)
  );
  const meters = (mm: number) => (mm / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
  function shrinkToMin() {
    if (isSide) state.setRoomWidthMm(minAcrossMm);
    else state.setRoomDepthMm(minAcrossMm);
  }

  const hasTechInfo = Boolean(layout?.exhaust || layout?.electrical || layout?.hydraulics);
  const areaM2 = Math.round((state.roomWidthMm * state.roomDepthMm) / 10_000) / 100;
  const totalMachines = state.machines.reduce((n, m) => n + m.qty, 0);
  const m2 = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

  // Cada assunto num bloco próprio (fieldset com título), na ordem em que a
  // loja é montada: ambiente → máquinas → mobiliário → identidade visual.
  return (
    <section aria-label="Parâmetros da lavanderia">
      <fieldset>
        <SectionTitle icon={<IconRuler />} chip={`${m2(areaM2)} m²`}>
          Ambiente
        </SectionTitle>
        <label>
          Orientação
          <select
            value={state.orientation}
            onChange={(e) => state.setOrientation(e.target.value as LayoutOrientation)}
          >
            <option value="back">Fileira na parede de fundo</option>
            <option value="side">Fileira na parede lateral</option>
          </select>
        </label>

        {/* Medidas em grade 2 × 2, cada uma com a unidade dentro do campo */}
        <div className="dim-grid">
          <label className="dim">
            <span className="dim-label">Largura</span>
            <span className="dim-field">
              <input
                type="number"
                step={0.1}
                min={0.1}
                value={state.roomWidthMm / 1000}
                onChange={(e) => state.setRoomWidthMm(Number(e.target.value) * 1000)}
              />
              <i aria-hidden="true">m</i>
            </span>
          </label>

          <label className="dim">
            <span className="dim-label">Comprimento</span>
            <span className="dim-field">
              <input
                type="number"
                step={0.1}
                min={0.1}
                value={state.roomDepthMm / 1000}
                onChange={(e) => state.setRoomDepthMm(Number(e.target.value) * 1000)}
              />
              <i aria-hidden="true">m</i>
            </span>
          </label>

          <label className="dim">
            <span className="dim-label">Área Total</span>
            <span className="dim-field">
              <input
                type="number"
                step={0.5}
                min={0}
                disabled={state.roomWidthMm <= 0}
                value={areaM2}
                onChange={(e) => state.setRoomAreaM2(Number(e.target.value))}
              />
              <i aria-hidden="true">m²</i>
            </span>
          </label>

          <label className="dim">
            <span className="dim-label">Pé-direito</span>
            <span className="dim-field">
              <input
                type="number"
                step={0.1}
                min={0.1}
                value={state.ceilingHeightMm / 1000}
                onChange={(e) => state.setCeilingHeightMm(Number(e.target.value) * 1000)}
              />
              <i aria-hidden="true">m</i>
            </span>
          </label>
        </div>

        {/* Vitrine de vidro: onde tem vidro é a frente da loja (com a entrada). */}
        <div className="seg-field" role="radiogroup" aria-label="Vitrine de vidro">
          <span className="dim-label">Vitrine de vidro</span>
          <div className="seg-options">
            {(
              [
                ["front", "Frente"],
                ["left", "Esquerda"],
                ["right", "Direita"],
              ] as const
            ).map(([value, label]) => {
              const blocked = value !== "front" && isSide && state.machineWall === value;
              return (
                <label key={value} className={storefront === value ? "seg-option is-on" : "seg-option"}
                  title={blocked ? "A fileira de máquinas está nesta parede" : undefined}>
                  <input type="radio" name="storefront" value={value} checked={storefront === value} disabled={blocked}
                    onChange={() => state.setStorefront(value)} />
                  {label}
                </label>
              );
            })}
          </div>
        </div>

        <label className="switch-row">
          <input type="checkbox" role="switch" checked={state.doorEnabled} onChange={state.toggleDoor} />
          {storefront === "front" ? "Porta frontal" : "Porta de entrada (vitrine)"}
        </label>
      </fieldset>

      <fieldset>
        <SectionTitle icon={<IconWasher />} chip={totalMachines > 0 ? `${totalMachines} na loja` : "nenhuma"}>
          Máquinas
        </SectionTitle>
        {/* Cada máquina numa linha com − / +; as que estão na loja ficam destacadas */}
        <div className="mach-list">
          {catalog.map((machine) => {
            const qty = state.machines.find((m) => m.catalogId === machine.id)?.qty ?? 0;
            const name = `${machine.brand} ${machine.model}`;
            return (
              <div key={machine.id} className={qty > 0 ? "mach-row is-on" : "mach-row"}>
                <span className="mach-name">
                  <small>
                    {machine.brand} · {Math.round(machine.widthMm / 10)}×{Math.round(machine.depthMm / 10)} cm
                  </small>
                  {machine.model}
                </span>
                <span className="stepper">
                  <button type="button" title="Tirar uma" aria-label="Diminuir" disabled={qty <= 0}
                    onClick={() => state.setMachineQty(machine.id, Math.max(0, qty - 1))}>
                    −
                  </button>
                  <input
                    type="number"
                    min={0}
                    aria-label={name}
                    value={qty}
                    onChange={(e) => state.setMachineQty(machine.id, Number(e.target.value))}
                  />
                  <button type="button" title="Pôr mais uma" aria-label="Aumentar"
                    onClick={() => state.setMachineQty(machine.id, qty + 1)}>
                    +
                  </button>
                </span>
              </div>
            );
          })}
        </div>

        {isSide && (
          <label>
            Parede das máquinas
            <select
              value={state.machineWall}
              onChange={(e) => state.setMachineWall(e.target.value as TechAccessSide)}
            >
              <option value="left">Esquerda da planta</option>
              <option value="right">Direita da planta</option>
            </select>
          </label>
        )}

        <label>
          Lado de acesso técnico
          <select
            value={state.techAccessSide}
            onChange={(e) => state.setTechAccessSide(e.target.value as TechAccessSide)}
          >
            {/* Em "side" a fileira corre de cima pra baixo na planta. */}
            <option value="left">{isSide ? "Cima" : "Esquerda"}</option>
            <option value="right">{isSide ? "Baixo" : "Direita"}</option>
          </select>
        </label>
      </fieldset>

      <fieldset>
        <SectionTitle icon={<IconSofa />} chip={`${onCount} de ${furnitureItems.length}`}>
          Mobiliário
        </SectionTitle>
        <p className="furn-hint">Ligue ou desligue cada item da loja.</p>
        {trafficOnly && minAcrossMm > 0 && (
          <div className="traffic-note" role="note">
            <strong>Salão só de passagem</strong>
            <span>
              Sem mesa, cadeiras ou balcão, basta 1,20 m pra entrar, lavar e sair. Mínimo da loja:{" "}
              {meters(minAcrossMm)} m de {isSide ? "largura" : "comprimento"}.
            </span>
            {acrossMm > minAcrossMm && (
              <button type="button" onClick={shrinkToMin}>
                Encolher pra {meters(minAcrossMm)} m
              </button>
            )}
          </div>
        )}
      </fieldset>

      {state.furnitureEnabled && (
        <div className="sub-group">
          {item("totem", "Totem de pagamento", (
            <label>
              Lado do totem
              {isSide ? (
                // Em "side" o totem fica sempre colado numa das pontas da
                // fileira: antes da primeira máquina ou depois da última.
                <select
                  value={state.totemSide}
                  onChange={(e) => state.setTotemSide(e.target.value as TechAccessSide)}
                >
                  <option value="left">Ao lado da primeira máquina (T1)</option>
                  <option value="right">
                    Ao lado da última máquina (T{state.machines.reduce((n, m) => n + m.qty, 0)})
                  </option>
                </select>
              ) : (
                <select
                  value={state.totemSide}
                  onChange={(e) => state.setTotemSide(e.target.value as TechAccessSide)}
                >
                  <option value="left">Esquerda</option>
                  <option value="right">Direita</option>
                </select>
              )}
            </label>
          ))}

          {item("table", "Mesa", isSide
            ? slotSelect("Lado da mesa", state.tableSlot, state.setTableSlot)
            : sideSelect("Lado da mesa", state.tableSide, state.setTableSide))}

          {item("chairs", "Cadeiras", isSide
            ? slotSelect("Lado das cadeiras", state.chairsSlot, state.setChairsSlot)
            : sideSelect("Lado das cadeiras", state.chairsSide, state.setChairsSide))}

          {item("ac", "Ar-condicionado", (
            <>
            {isSide
              ? slotSelect("Lado do ar-condicionado", state.acSlot, state.setAcSlot)
              : sideSelect("Lado do ar-condicionado", state.acSide, state.setAcSide)}
            <label>
              Ar-condicionado (BTU/h)
              {layout && (
                <p>
                  Sugestão automática: {layout.acSuggestedBTU.toLocaleString("pt-BR")} BTU/h (área
                  social {layout.salonAreaM2.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} m²)
                </p>
              )}
              <select
                value={state.acOverrideBTU ?? "auto"}
                onChange={(e) =>
                  state.setAcOverrideBTU(e.target.value === "auto" ? null : Number(e.target.value))
                }
              >
                <option value="auto">Automático (sugerido)</option>
                {AC_SIZES_BTU.map((btu) => (
                  <option key={btu} value={btu}>
                    {btu.toLocaleString("pt-BR")} BTU/h
                  </option>
                ))}
              </select>
            </label>
            </>
          ))}

          {premium && item("counter", "Balcão premium", isSide
            ? slotSelect("Lado do balcão", state.counterSlot, state.setCounterSlot)
            : sideSelect("Lado do balcão", state.counterSide, state.setCounterSide))}

          {premium && item("pufs", "Pufs")}
        </div>
      )}

      {show3dOptions && (
        <>
          <LogoUpload />
          <FacadeControls />
        </>
      )}

      {hasTechInfo && (
        <fieldset>
          <SectionTitle icon={<IconInfo />}>Informações técnicas</SectionTitle>
          {layout?.exhaust && (
            <p data-exhaust-info role={layout.exhaust.withinLimit ? undefined : "alert"}>
              Exaustão das secadoras: duto Ø{layout.exhaust.outletDiameterMm} mm,{" "}
              {(layout.exhaust.lengthMm / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} m
              até a saída pela parede de trás (máx.{" "}
              {(layout.exhaust.maxLengthMm / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} m).
              {!layout.exhaust.withinLimit && " Acima do limite do manual: reduza a fileira ou o trajeto."}
            </p>
          )}

          {layout?.electrical && (
            <p data-electrical-info>
              Elétrica suspensa: {layout.electrical.summary.machines} perfilado(s) de alumínio, com{" "}
              {layout.electrical.summary.dryerSockets} tomada(s) Steck (
              {layout.electrical.machines[0].dryerSocket.amperage ?? "?"} A no 1º maquinário),{" "}
              {layout.electrical.summary.sockets220} tomadas 220 V (lavadora e dosadoras, caixa vertical) e{" "}
              {layout.electrical.summary.customerOutlets} tomadas 127 V para clientes, entre as cadeiras.
            </p>
          )}

          {layout?.hydraulics && (
            <p data-hydraulics-info>
              Hidráulica: barramento Ø{layout.hydraulics.summary.mainDiameterMm} mm (
              {layout.hydraulics.summary.supplyFlowLpm} L/min, pressão de{" "}
              {layout.hydraulics.summary.pressureKpa.min} a {layout.hydraulics.summary.pressureKpa.max} kPa
              com pressurizador); esgoto suspenso Ø
              {Math.round(layout.hydraulics.summary.drainDiameterMm)} mm,{" "}
              {layout.hydraulics.summary.drainFlowLpm} L/min de dreno; dosagem:{" "}
              {layout.hydraulics.summary.dosingPumps} bombas dosadoras (par por lavadora).
            </p>
          )}
        </fieldset>
      )}
    </section>
  );
}
