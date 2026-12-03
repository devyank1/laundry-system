import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import type { AuthState } from "./useAuth";

const auth = vi.hoisted(() => ({ state: null as unknown as AuthState }));
vi.mock("./useAuth", () => ({ useAuth: () => auth.state }));

const guard = vi.hoisted(() => ({ useSessionGuard: vi.fn() }));
vi.mock("./useSessionGuard", () => guard);

vi.mock("../ui/CompleteRegistrationPage", () => ({
  CompleteRegistrationPage: () => <h1>Complete seu cadastro</h1>,
  BasicDataPage: () => <h1>Só mais um passo</h1>,
}));
vi.mock("../ui/MfaPage", () => ({ MfaPage: ({ mode }: { mode: string }) => <h1>Código do celular ({mode})</h1> }));

import { RequireAuth, RequireMfa, RequireRegistration, RequireRole } from "./RouteGuards";

function setAuth(partial: Partial<AuthState>) {
  auth.state = { profile: null, loading: false, signOut: async () => {}, refreshProfile: async () => {}, ...partial };
}

const admin = { id: "u1", role: "admin" as const, companyId: null, isOwner: false, active: true, fullName: null, registrationComplete: false };
const empresa = { id: "u2", role: "empresa" as const, companyId: "c1", isOwner: true, active: true, fullName: "Dono", registrationComplete: true };

beforeEach(() => setAuth({}));

describe("RequireAuth", () => {
  it("redireciona pra /login quando profile é null e loading é false", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/login" element={<p>tela de login</p>} />
          <Route path="/" element={<RequireAuth><p>conteúdo protegido</p></RequireAuth>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("tela de login")).toBeInTheDocument();
    expect(screen.queryByText("conteúdo protegido")).not.toBeInTheDocument();
  });

  it("não redireciona nem mostra o conteúdo enquanto carrega", () => {
    setAuth({ loading: true });
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/login" element={<p>tela de login</p>} />
          <Route path="/" element={<RequireAuth><p>conteúdo protegido</p></RequireAuth>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByText("tela de login")).not.toBeInTheDocument();
    expect(screen.queryByText("conteúdo protegido")).not.toBeInTheDocument();
  });

  it("renderiza o conteúdo quando há profile", () => {
    setAuth({ profile: admin });
    render(<MemoryRouter><RequireAuth><p>conteúdo protegido</p></RequireAuth></MemoryRouter>);
    expect(screen.getByText("conteúdo protegido")).toBeInTheDocument();
  });
});

describe("RequireRole", () => {
  it("mostra ForbiddenPage quando o papel do profile não está em roles", () => {
    setAuth({ profile: empresa });
    render(<MemoryRouter><RequireRole roles={["admin"]}><p>painel admin</p></RequireRole></MemoryRouter>);
    expect(screen.getByRole("heading", { name: /sem permissão/i })).toBeInTheDocument();
    expect(screen.queryByText("painel admin")).not.toBeInTheDocument();
  });

  it("renderiza children quando o papel está em roles", () => {
    setAuth({ profile: admin });
    render(<MemoryRouter><RequireRole roles={["admin"]}><p>painel admin</p></RequireRole></MemoryRouter>);
    expect(screen.getByText("painel admin")).toBeInTheDocument();
  });

  it("liga a vigilância da sessão única quando há usuário logado", () => {
    setAuth({ profile: admin });
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<RequireAuth><p>conteúdo protegido</p></RequireAuth>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(guard.useSessionGuard).toHaveBeenCalledWith(true);
  });
});

describe("RequireRegistration", () => {
  function renderApp() {
    render(<RequireRegistration><p>o app</p></RequireRegistration>);
  }
  it("vendedor sem cadastro completo cai na tela de cadastro", () => {
    setAuth({ profile: { ...empresa, isOwner: false, registrationComplete: false } });
    renderApp();
    expect(screen.getByText("Complete seu cadastro")).toBeInTheDocument();
    expect(screen.queryByText("o app")).not.toBeInTheDocument();
  });
  it("dono de empresa já existente sem cadastro também cai no cadastro", () => {
    setAuth({ profile: { ...empresa, registrationComplete: false } });
    renderApp();
    expect(screen.getByText("Complete seu cadastro")).toBeInTheDocument();
  });
  it("admin sem cadastro também cai no cadastro", () => {
    setAuth({ profile: admin });
    renderApp();
    expect(screen.getByText("Complete seu cadastro")).toBeInTheDocument();
  });
  it("cadastro antigo sem data de nascimento completa só o que falta", () => {
    setAuth({ profile: { ...empresa, birthDate: null } });
    renderApp();
    expect(screen.getByText("Só mais um passo")).toBeInTheDocument();
    expect(screen.queryByText("o app")).not.toBeInTheDocument();
  });
  it("admin com cadastro e data de nascimento vê o app", () => {
    setAuth({ profile: { ...admin, registrationComplete: true, birthDate: "1990-01-01" } });
    renderApp();
    expect(screen.getByText("o app")).toBeInTheDocument();
  });
  it("empresa com cadastro completo vê o app", () => {
    setAuth({ profile: empresa });
    renderApp();
    expect(screen.getByText("o app")).toBeInTheDocument();
  });
});

describe("RequireMfa", () => {
  it("admin que precisa do código vê a tela do código, não o app", () => {
    setAuth({ profile: { ...admin, mfa: "verify" } });
    render(<RequireMfa><p>o app</p></RequireMfa>);
    expect(screen.getByText("Código do celular (verify)")).toBeInTheDocument();
    expect(screen.queryByText("o app")).not.toBeInTheDocument();
  });

  it("admin sem celular cadastrado vê o cadastro", () => {
    setAuth({ profile: { ...admin, mfa: "enroll" } });
    render(<RequireMfa><p>o app</p></RequireMfa>);
    expect(screen.getByText("Código do celular (enroll)")).toBeInTheDocument();
  });

  it("admin sem estado de MFA conhecido também não entra", () => {
    setAuth({ profile: admin });
    render(<RequireMfa><p>o app</p></RequireMfa>);
    expect(screen.queryByText("o app")).not.toBeInTheDocument();
  });

  it("admin com código ok e empresa entram direto", () => {
    setAuth({ profile: { ...admin, mfa: "ok" } });
    const { unmount } = render(<RequireMfa><p>o app</p></RequireMfa>);
    expect(screen.getByText("o app")).toBeInTheDocument();
    unmount();
    setAuth({ profile: empresa });
    render(<RequireMfa><p>o app</p></RequireMfa>);
    expect(screen.getByText("o app")).toBeInTheDocument();
  });
});
