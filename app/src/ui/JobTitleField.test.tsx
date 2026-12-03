import { describe, expect, it } from "vitest";
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { JobTitleField } from "./JobTitleField";

function Harness({ initial = "" }: { initial?: string }) {
  const [v, setV] = useState(initial);
  return (
    <>
      <JobTitleField value={v} onChange={setV} />
      <output>{v}</output>
    </>
  );
}

describe("JobTitleField", () => {
  it("escolhe um cargo da lista", async () => {
    render(<Harness />);
    await userEvent.selectOptions(screen.getByLabelText("Cargo"), "Líder técnico");
    expect(screen.getByRole("status")).toHaveTextContent("Líder técnico");
  });

  it("Outro abre campo pra escrever", async () => {
    render(<Harness />);
    await userEvent.selectOptions(screen.getByLabelText("Cargo"), "Outro");
    await userEvent.type(screen.getByLabelText("Qual cargo?"), "Supervisor");
    expect(screen.getByRole("status")).toHaveTextContent("Supervisor");
  });

  it("cargo antigo fora da lista aparece como Outro, já preenchido", () => {
    render(<Harness initial="Vendedora" />);
    expect(screen.getByLabelText("Cargo")).toHaveValue("Outro");
    expect(screen.getByLabelText("Qual cargo?")).toHaveValue("Vendedora");
  });
});
