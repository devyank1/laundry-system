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
  it("a pessoa escreve o próprio cargo", async () => {
    render(<Harness />);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Cargo"), "Líder técnico");
    expect(screen.getByRole("status")).toHaveTextContent("Líder técnico");
  });

  it("mostra o cargo já salvo", () => {
    render(<Harness initial="Vendedora" />);
    expect(screen.getByLabelText("Cargo")).toHaveValue("Vendedora");
  });
});
