import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AddressResult } from "../geo/geoStudy";

const runGeoStudy = vi.fn();
const sendCompetitorFeedback = vi.fn();
const goToPlace = vi.fn();
vi.mock("../geo/geoStudy", async (orig) => ({
  ...(await orig<typeof import("../geo/geoStudy")>()),
  runGeoStudy: (...a: unknown[]) => runGeoStudy(...a),
  sendCompetitorFeedback: (...a: unknown[]) => sendCompetitorFeedback(...a),
  goToPlace: (...a: unknown[]) => goToPlace(...a),
}));
vi.mock("./GeoStudyMap", async (orig) => ({
  ...(await orig<typeof import("./GeoStudyMap")>()),
  // Mapa falso: um botão faz o papel do clique no mapa.
  GeoStudyMap: ({ onPick, focus }: { onPick?: (p: { lat: number; lng: number }) => void; focus?: { lat: number; lng: number } | null }) => (
    <button type="button" data-testid="map" data-focus={focus ? `${focus.lat},${focus.lng}` : ""} onClick={() => onPick?.({ lat: -20.81234, lng: -49.37654 })}>
      mapa
    </button>
  ),
}));

import { GeoStudyPanel } from "./GeoStudyPanel";

function result(over: Partial<AddressResult> = {}): AddressResult {
  return {
    input: "Av. Bady Bassitt, 4000",
    status: "ok",
    location: { lat: -20.8, lng: -49.38, label: "AVENIDA BADY BASSITT, 4005 · São José do Rio Preto/SP" },
    city: { code: 3549805, name: "São José do Rio Preto", uf: "SP" },
    score: {
      total: 93,
      missing: [],
      parts: [
        { key: "concorrencia", title: "Concorrência", score: 87, weight: 0.35, reasons: ["1 lavanderia não confirmada a menos de 500 m (pesa pouco)"] },
        { key: "demanda", title: "Moradias em volta", score: 100, weight: 0.35, reasons: ["≈ 3.436 domicílios no raio"] },
        { key: "movimento", title: "Movimento da rua", score: 87, weight: 0.2, label: "Alto", reasons: ["Endereço em avenida principal"] },
      ],
    },
    area: { households: 3436, houses: 900, apartments: 2536, pop_est: 5341 },
    competitors: [{ key: "lavanderia in casa@-20.8,-49.3", name: "LAVANDERIA IN CASA", lat: -20.8, lng: -49.38, dist_m: 462, class: "nao_confirmado", sources: ["ibge_cnefe_2022"], reviews: null, rating: null }],
    movement: { roadClass: "primary", roadName: null, magnets: 6, congestion: null },
    students: { superior: 1, schools: 14 },
    points: [],
    warnings: [],
    sources: [{ id: "ibge_cnefe_2022", name: "CNEFE, Censo 2022", publisher: "IBGE", url: "https://ibge", license: "pública", ref_date: "2022-07-31", loaded_at: null }],
    ...over,
  };
}

beforeEach(() => {
  runGeoStudy.mockReset();
  sendCompetitorFeedback.mockReset().mockResolvedValue(undefined);
  goToPlace.mockReset();
});

describe("GeoStudyPanel", () => {
  it("marca o ponto no mapa em vez de digitar e manda as coordenadas", async () => {
    runGeoStudy.mockResolvedValue([result()]);
    render(<GeoStudyPanel />);
    await userEvent.click(screen.getByRole("button", { name: "Marcar o ponto 1 no mapa" }));
    expect(screen.getByRole("status")).toHaveTextContent("Clique no mapa onde fica o ponto 1");
    await userEvent.click(screen.getByTestId("map"));
    expect(screen.getByText(/No mapa · -20.8123, -49.3765/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Endereço 1")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Fazer estudo" }));
    expect(runGeoStudy).toHaveBeenCalledWith({ radius: 500, addresses: [{ lat: -20.81234, lng: -49.37654 }] });
    // Desmarcar volta para o campo de texto.
    await userEvent.click(screen.getByRole("button", { name: "Desmarcar ponto 1" }));
    expect(screen.getByLabelText("Endereço 1")).toBeInTheDocument();
  });

  it("não pede cidade: manda até 3 endereços preenchidos e o raio", async () => {
    runGeoStudy.mockResolvedValue([result()]);
    render(<GeoStudyPanel onClose={() => {}} />);
    expect(screen.queryByLabelText("Cidade")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Endereço 1"), "Av. Bady Bassitt, 4000");
    await userEvent.click(screen.getByRole("button", { name: "Adicionar endereço" }));
    await userEvent.click(screen.getByRole("button", { name: "Adicionar endereço" }));
    expect(screen.getByRole("button", { name: "Adicionar endereço" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Endereço 3"), "  Rua X, 10 ");
    await userEvent.click(screen.getByLabelText(/1 km/));
    await userEvent.click(screen.getByRole("button", { name: "Fazer estudo" }));
    expect(runGeoStudy).toHaveBeenCalledWith({
      radius: 1000,
      addresses: [{ text: "Av. Bady Bassitt, 4000" }, { text: "Rua X, 10" }],
    });
  });

  it("não envia sem nenhum ponto", async () => {
    render(<GeoStudyPanel onClose={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Fazer estudo" }));
    expect(await screen.findByText(/Marque pelo menos um ponto no mapa ou digite um endereço/)).toBeInTheDocument();
    expect(runGeoStudy).not.toHaveBeenCalled();
  });

  it("Ir para…: leva o mapa até o lugar buscado", async () => {
    goToPlace.mockResolvedValue({ lat: -20.81, lng: -49.38, label: "São José do Rio Preto - SP", bounds: null });
    render(<GeoStudyPanel />);
    await userEvent.type(screen.getByLabelText("Ir para no mapa"), "Rio Preto");
    await userEvent.click(screen.getByRole("button", { name: "Ir" }));
    expect(goToPlace).toHaveBeenCalledWith("Rio Preto");
    expect(await screen.findByTestId("map")).toHaveAttribute("data-focus", "-20.81,-49.38");
  });

  it("Ir para…: lugar não encontrado mostra o aviso", async () => {
    goToPlace.mockRejectedValue(new Error("Lugar não encontrado."));
    render(<GeoStudyPanel />);
    await userEvent.type(screen.getByLabelText("Ir para no mapa"), "xyzxyz");
    await userEvent.click(screen.getByRole("button", { name: "Ir" }));
    expect(await screen.findByText("Lugar não encontrado.")).toBeInTheDocument();
  });

  it("mostra nota, partes explicadas, concorrentes, melhor opção e fontes", async () => {
    runGeoStudy.mockResolvedValue([
      result(),
      result({ input: "Rua Calma, 300", location: { lat: -20.8, lng: -49.3, label: "RUA CALMA, 280" }, score: { total: 42, missing: [], parts: [] }, competitors: [] }),
    ]);
    render(<GeoStudyPanel onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText("Endereço 1"), "a");
    await userEvent.click(screen.getByRole("button", { name: "Fazer estudo" }));

    const best = await screen.findByRole("article", { name: /AVENIDA BADY BASSITT/ });
    expect(within(best).getByText("93")).toBeInTheDocument();
    expect(within(best).getByText("Melhor opção")).toBeInTheDocument();
    expect(within(best).getByText(/3.436 domicílios/)).toBeInTheDocument();
    expect(within(best).getByText("Alto")).toBeInTheDocument();
    expect(within(best).getByText("LAVANDERIA IN CASA")).toBeInTheDocument();
    expect(within(best).getByText("Não confirmado")).toBeInTheDocument();
    // Lista lateral: os dois endereços com a nota; só o escolhido mostra o detalhe.
    const list = screen.getByRole("list", { name: "Endereços comparados" });
    expect(within(list).getByText("42")).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: /RUA CALMA/ })).not.toBeInTheDocument();
    await userEvent.click(within(list).getByRole("button", { name: /RUA CALMA/ }));
    const other = screen.getByRole("article", { name: /RUA CALMA/ });
    expect(within(other).queryByText("Melhor opção")).not.toBeInTheDocument();
    expect(within(other).getByText(/Nenhuma lavanderia/)).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: /AVENIDA BADY BASSITT/ })).not.toBeInTheDocument();
    expect(within(list).getAllByText(/5.341 pessoas no raio/)).toHaveLength(2);
    expect(screen.queryByText(/CNEFE, Censo 2022/)).not.toBeInTheDocument();
    expect(screen.getByText(/estimativa/i)).toBeInTheDocument();
  });

  it("lavanderia achada só pelo Google aparece na lista com a marca Google Maps", async () => {
    runGeoStudy.mockResolvedValue([
      result({
        competitors: [
          { key: "gpid:g2", name: "Lav Hub Rio Preto", lat: -20.81, lng: -49.38, dist_m: 300, class: "direto", sources: ["google_places"], reviews: 12, rating: 4.6, onMap: false },
          { key: "lavanderia in casa@-20.8,-49.3", name: "LAVANDERIA IN CASA", lat: -20.8, lng: -49.38, dist_m: 462, class: "nao_confirmado", sources: ["ibge_cnefe_2022"], reviews: null, rating: null, onMap: true },
        ],
      }),
    ]);
    render(<GeoStudyPanel onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText("Endereço 1"), "a");
    await userEvent.click(screen.getByRole("button", { name: "Fazer estudo" }));
    const card = await screen.findByRole("article", { name: /AVENIDA BADY BASSITT/ });
    const google = within(card).getByText("Lav Hub Rio Preto").closest("li")!;
    expect(within(google).getByText("Google Maps")).toBeInTheDocument();
    expect(within(google).getByText(/fora do mapa/)).toBeInTheDocument();
    const ibge = within(card).getByText("LAVANDERIA IN CASA").closest("li")!;
    expect(within(ibge).queryByText("Google Maps")).not.toBeInTheDocument();
  });

  it("endereço não encontrado aparece com aviso, sem nota", async () => {
    runGeoStudy.mockResolvedValue([
      result({ input: "Rua Inexistente", status: "endereco_nao_encontrado", score: null, location: null, competitors: [], warnings: ["Endereço não encontrado. Confira rua, número e cidade."] }),
    ]);
    render(<GeoStudyPanel onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText("Endereço 1"), "Rua Inexistente");
    await userEvent.click(screen.getByRole("button", { name: "Fazer estudo" }));
    const card = await screen.findByRole("article", { name: /Rua Inexistente/ });
    expect(within(card).getByText(/Endereço não encontrado/)).toBeInTheDocument();
    expect(within(card).queryByText("/100")).not.toBeInTheDocument();
  });

  it("erro do servidor aparece com a mensagem amigável", async () => {
    runGeoStudy.mockRejectedValue(new Error("Limite de 30 estudos por dia atingido."));
    render(<GeoStudyPanel onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText("Endereço 1"), "a");
    await userEvent.click(screen.getByRole("button", { name: "Fazer estudo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Limite de 30 estudos");
  });

  it("vendedor corrige um concorrente", async () => {
    runGeoStudy.mockResolvedValue([result()]);
    render(<GeoStudyPanel onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText("Endereço 1"), "a");
    await userEvent.click(screen.getByRole("button", { name: "Fazer estudo" }));
    await userEvent.selectOptions(await screen.findByLabelText("Corrigir LAVANDERIA IN CASA"), "nao_existe");
    expect(sendCompetitorFeedback).toHaveBeenCalledWith("lavanderia in casa@-20.8,-49.3", "nao_existe");
    expect(await screen.findByText("Não concorre")).toBeInTheDocument();
    expect(screen.getByText(/vale para os próximos estudos/)).toBeInTheDocument();
  });
});

describe("GeoStudyPanel: primeira busca numa cidade", () => {
  const preparing = (): AddressResult =>
    result({ status: "preparando_cidade", score: null, location: null, competitors: [], sources: [], warnings: ["Preparando os dados de Mirassol/SP (IBGE). É a primeira busca nesta cidade: leva cerca de 2 minutos e o estudo continua sozinho."] });

  it("mostra que está preparando e tenta de novo sozinho até sair o estudo", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      runGeoStudy.mockResolvedValueOnce([preparing()]).mockResolvedValueOnce([preparing()]).mockResolvedValueOnce([result()]);
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<GeoStudyPanel onClose={() => {}} />);
      await user.type(screen.getByLabelText("Endereço 1"), "Rua A, 1");
      await user.click(screen.getByRole("button", { name: "Fazer estudo" }));
      expect(await screen.findByRole("status")).toHaveTextContent("Preparando os dados de Mirassol/SP");
      expect(screen.getByRole("button", { name: "Montando o estudo…" })).toBeDisabled();
      await vi.advanceTimersByTimeAsync(20_000);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await screen.findByRole("article", { name: /AVENIDA BADY BASSITT/ })).toBeInTheDocument();
      expect(runGeoStudy).toHaveBeenCalledTimes(3);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("cidade não encontrada aparece como erro do formulário", async () => {
    runGeoStudy.mockResolvedValue([
      result({ status: "cidade_nao_encontrada", score: null, location: null, competitors: [], warnings: ['Cidade "Atlantida" não encontrada. Escreva o nome completo e o estado.'] }),
    ]);
    render(<GeoStudyPanel onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText("Endereço 1"), "a");
    await userEvent.click(screen.getByRole("button", { name: "Fazer estudo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("não encontrada");
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
  });
});

describe("GeoStudyPanel como aba", () => {
  it("fica na página, sem botão de fechar", () => {
    render(<GeoStudyPanel />);
    expect(screen.getByRole("region", { name: "Geomarketing para expansão" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fechar" })).not.toBeInTheDocument();
  });
});
