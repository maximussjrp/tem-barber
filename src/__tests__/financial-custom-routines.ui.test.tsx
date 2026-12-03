/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import ContasRecorrentesPage from "@/app/admin/financeiro/recorrentes/page";

const mockCategoriesTree = [
  {
    id: "cat-group-03",
    code: "03",
    name: "Despesas Operacionais",
    classification: "FIXED_EXPENSE",
    parentCategoryId: null,
    isActive: true,
    depth: 0,
    isLeaf: false,
    children: [
      {
        id: "cat-301",
        code: "03.01",
        name: "Aluguel",
        classification: "FIXED_EXPENSE",
        parentCategoryId: "cat-group-03",
        isActive: true,
        depth: 1,
        isLeaf: true,
        children: [],
      },
      {
        id: "cat-302",
        code: "03.02",
        name: "Água",
        classification: "FIXED_EXPENSE",
        parentCategoryId: "cat-group-03",
        isActive: true,
        depth: 1,
        isLeaf: true,
        children: [],
      },
      {
        id: "cat-303",
        code: "03.03",
        name: "Energia",
        classification: "FIXED_EXPENSE",
        parentCategoryId: "cat-group-03",
        isActive: true,
        depth: 1,
        isLeaf: true,
        children: [],
      },
      {
        id: "cat-304",
        code: "03.04",
        name: "Internet e Telefonia",
        classification: "FIXED_EXPENSE",
        parentCategoryId: "cat-group-03",
        isActive: true,
        depth: 1,
        isLeaf: true,
        children: [],
      },
      {
        id: "cat-305",
        code: "03.05",
        name: "Sistemas e Software",
        classification: "FIXED_EXPENSE",
        parentCategoryId: "cat-group-03",
        isActive: true,
        depth: 1,
        isLeaf: true,
        children: [],
      },
      {
        id: "cat-306",
        code: "03.06",
        name: "Contabilidade",
        classification: "FIXED_EXPENSE",
        parentCategoryId: "cat-group-03",
        isActive: true,
        depth: 1,
        isLeaf: true,
        children: [],
      },
      {
        id: "cat-custom-sec",
        code: "03.99",
        name: "Monitoramento e Segurança",
        classification: "FIXED_EXPENSE",
        parentCategoryId: "cat-group-03",
        isActive: true,
        depth: 1,
        isLeaf: true,
        children: [],
      },
      {
        id: "cat-custom-mkt",
        code: "04.01",
        name: "Marketing Digital",
        classification: "VARIABLE_COST",
        parentCategoryId: "cat-group-03",
        isActive: true,
        depth: 1,
        isLeaf: true,
        children: [],
      },
      {
        id: "cat-inactive",
        code: "03.98",
        name: "Categoria Inativa",
        classification: "FIXED_EXPENSE",
        parentCategoryId: "cat-group-03",
        isActive: false,
        depth: 1,
        isLeaf: true,
        children: [],
      },
    ],
  },
  {
    id: "cat-rev-01",
    code: "01.01",
    name: "Receita de Serviços",
    classification: "REVENUE",
    parentCategoryId: null,
    isActive: true,
    depth: 0,
    isLeaf: true,
    children: [],
  },
];

const mockCustomRoutine = {
  id: "routine-custom-1",
  barbershopId: "b-1",
  createdById: "u-1",
  categoryId: "cat-custom-sec",
  title: "Alarme Verisure",
  kind: "PAYABLE",
  amountMode: "FIXED",
  baseAmount: "320.00",
  frequency: "MONTHLY",
  dueDay: 15,
  startDate: "2026-03-01",
  endDate: "2026-12-31",
  startDateCivil: "2026-03-01",
  endDateCivil: "2026-12-31",
  notes: "Plano comercial",
  isActive: true,
  createdAt: "2026-03-01T00:00:00Z",
  updatedAt: "2026-03-01T00:00:00Z",
  category: {
    id: "cat-custom-sec",
    code: "03.99",
    name: "Monitoramento e Segurança",
  },
};

describe("G1 — Contas Recorrentes Personalizadas (TC01–TC18)", () => {
  let fetchSpy: any;

  beforeEach(() => {
    fetchSpy = vi.spyOn(global, "fetch");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setupFetch(routines: any[] = [], categories: any[] = mockCategoriesTree) {
    fetchSpy.mockImplementation(async (url: string, init?: any) => {
      if (url.includes("/api/admin/financial/categories")) {
        return { ok: true, status: 200, json: async () => categories } as any;
      }
      if (url.includes("/api/admin/financial/routines") && (!init?.method || init.method === "GET")) {
        return { ok: true, status: 200, json: async () => ({ routines }) } as any;
      }
      if (url.endsWith("/api/admin/financial/routines") && init?.method === "POST") {
        const body = JSON.parse(init.body);
        return {
          ok: true,
          status: 201,
          json: async () => ({
            routine: {
              id: "routine-created",
              barbershopId: "b-1",
              createdById: "u-1",
              ...body,
              startDateCivil: body.startDate,
              endDateCivil: body.endDate ?? null,
              isActive: true,
              createdAt: "2026-12-02T00:00:00Z",
              updatedAt: "2026-12-02T00:00:00Z",
            },
          }),
        } as any;
      }
      if (url.includes("/deactivate") && init?.method === "POST") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ routine: { ...mockCustomRoutine, isActive: false } }),
        } as any;
      }
      if (url.includes("/api/admin/financial/routines/") && init?.method === "PATCH") {
        const body = JSON.parse(init.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({ routine: { ...mockCustomRoutine, ...body } }),
        } as any;
      }
      return { ok: false, status: 404, json: async () => ({ error: "Not Found" }) } as any;
    });
  }

  it("TC01 & TC02: preserva os 6 presets e exibe o botão '+ Nova conta recorrente' para usuário autorizado", async () => {
    setupFetch();
    render(<ContasRecorrentesPage />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /\+ Nova conta recorrente/i })).toBeInTheDocument();
    });

    expect(screen.getByText("Aluguel")).toBeInTheDocument();
    expect(screen.getByText("Água")).toBeInTheDocument();
    expect(screen.getByText("Energia")).toBeInTheDocument();
    expect(screen.getByText("Internet e Telefonia")).toBeInTheDocument();
    expect(screen.getByText("Sistemas e Software")).toBeInTheDocument();
    expect(screen.getByText("Contabilidade")).toBeInTheDocument();
  });

  it("TC03, TC04 & TC05: abre modal personalizado sem preset e filtra categorias (somente folha, ativa e PAYABLE)", async () => {
    setupFetch();
    render(<ContasRecorrentesPage />);

    const newBtn = await screen.findByRole("button", { name: /\+ Nova conta recorrente/i });
    fireEvent.click(newBtn);

    expect(screen.getByText("Nova Conta Recorrente")).toBeInTheDocument();
    const select = screen.getByLabelText(/Categoria financeira/i) as HTMLSelectElement;
    expect(select.value).toBe("");

    const optionTexts = Array.from(select.options).map((o) => o.text);
    // Categorias de despesa folha ativas incluídas
    expect(optionTexts.some((t) => t.includes("03.99 — Monitoramento e Segurança"))).toBe(true);
    expect(optionTexts.some((t) => t.includes("04.01 — Marketing Digital"))).toBe(true);
    // Receita, inativa e grupo não-folha excluídos
    expect(optionTexts.some((t) => t.includes("Receita de Serviços"))).toBe(false);
    expect(optionTexts.some((t) => t.includes("Categoria Inativa"))).toBe(false);
    expect(optionTexts.some((t) => t.includes("Despesas Operacionais"))).toBe(false);
  });

  it("TC06 & TC17: POST envia categoryId válido, kind PAYABLE, frequency MONTHLY e datas civis corretas", async () => {
    setupFetch();
    render(<ContasRecorrentesPage />);

    fireEvent.click(await screen.findByRole("button", { name: /\+ Nova conta recorrente/i }));

    fireEvent.change(screen.getByLabelText(/Categoria financeira/i), {
      target: { value: "cat-custom-mkt" },
    });
    fireEvent.change(screen.getByLabelText(/Nome da conta/i), {
      target: { value: "Tráfego Pago" },
    });
    fireEvent.change(screen.getByLabelText(/Valor mensal/i), {
      target: { value: "450.50" },
    });
    fireEvent.change(screen.getByLabelText(/Dia de vencimento/i), {
      target: { value: "20" },
    });
    fireEvent.change(screen.getByLabelText(/Mês inicial/i), {
      target: { value: "2026-04" },
    });
    fireEvent.change(screen.getByLabelText(/Mês final/i), {
      target: { value: "2026-10" },
    });

    fireEvent.click(screen.getByRole("button", { name: /criar rotina/i }));

    await waitFor(() => {
      const postCalls = fetchSpy.mock.calls.filter(
        (c: any[]) => c[0].endsWith("/api/admin/financial/routines") && c[1]?.method === "POST"
      );
      expect(postCalls.length).toBe(1);
      const body = JSON.parse(postCalls[0][1].body);
      expect(body).toMatchObject({
        categoryId: "cat-custom-mkt",
        title: "Tráfego Pago",
        kind: "PAYABLE",
        frequency: "MONTHLY",
        amountMode: "FIXED",
        baseAmount: "450.5",
        dueDay: 20,
        startDate: "2026-04-01",
        endDate: "2026-10-31",
      });
    });
  });

  it("TC07 & TC08: exibe rotina personalizada em 'Outras contas recorrentes' sem duplicar rotinas de presets", async () => {
    const presetRoutine = {
      ...mockCustomRoutine,
      id: "routine-preset-1",
      categoryId: "cat-301",
      title: "Aluguel Loja",
      category: { id: "cat-301", code: "03.01", name: "Aluguel" },
    };

    setupFetch([presetRoutine, mockCustomRoutine]);
    render(<ContasRecorrentesPage />);

    await waitFor(() => {
      expect(screen.getByText("Alarme Verisure")).toBeInTheDocument();
    });

    const customSection = screen.getByRole("region", { name: /Outras contas recorrentes/i });
    expect(within(customSection).getByText("Alarme Verisure")).toBeInTheDocument();
    expect(within(customSection).queryByText("Aluguel Loja")).not.toBeInTheDocument();
    expect(screen.getAllByText("Aluguel Loja").length).toBe(1);
  });

  it("TC09: rotina personalizada não desaparece quando sua categoria não é localizada no catálogo", async () => {
    const orphanRoutine = {
      ...mockCustomRoutine,
      id: "routine-orphan",
      categoryId: "cat-deleted-id",
      title: "Serviço Legado",
      category: undefined,
    };

    setupFetch([orphanRoutine]);
    render(<ContasRecorrentesPage />);

    const customSection = await screen.findByRole("region", { name: /Outras contas recorrentes/i });
    expect(within(customSection).getByText("Serviço Legado")).toBeInTheDocument();
    expect(within(customSection).getByText(/Categoria não localizada/i)).toBeInTheDocument();
    expect(within(customSection).getByText(/Categoria ausente ou inativa/i)).toBeInTheDocument();
  });

  it("TC10: edição de rotina personalizada funciona sem enviar categoryId, kind ou frequency", async () => {
    setupFetch([mockCustomRoutine]);
    render(<ContasRecorrentesPage />);

    const customSection = await screen.findByRole("region", { name: /Outras contas recorrentes/i });
    fireEvent.click(within(customSection).getByRole("button", { name: /Editar/i }));

    expect(screen.getByText(/Editar Rotina — Alarme Verisure/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Categoria financeira/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Nome da conta/i), {
      target: { value: "Alarme Verisure Pro" },
    });
    fireEvent.click(screen.getByRole("button", { name: /salvar alterações/i }));

    await waitFor(() => {
      const patchCalls = fetchSpy.mock.calls.filter(
        (c: any[]) => c[0].includes(`/api/admin/financial/routines/${mockCustomRoutine.id}`) && c[1]?.method === "PATCH"
      );
      expect(patchCalls.length).toBe(1);
      const body = JSON.parse(patchCalls[0][1].body);
      expect(body.title).toBe("Alarme Verisure Pro");
      expect(body.categoryId).toBeUndefined();
      expect(body.kind).toBeUndefined();
      expect(body.frequency).toBeUndefined();
    });
  });

  it("TC11, TC13 & TC14: desativação e reativação funcionam na seção personalizada sem DELETE e sem /routines/generate", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    setupFetch([mockCustomRoutine, { ...mockCustomRoutine, id: "routine-custom-2", title: "Seguro", isActive: false }]);
    render(<ContasRecorrentesPage />);

    const customSection = await screen.findByRole("region", { name: /Outras contas recorrentes/i });
    fireEvent.click(within(customSection).getByRole("button", { name: /Desativar/i }));
    fireEvent.click(within(customSection).getByRole("button", { name: /Reativar/i }));

    await waitFor(() => {
      const deactivateCalls = fetchSpy.mock.calls.filter((c: any[]) => c[0].includes("/deactivate") && c[1]?.method === "POST");
      const reactivateCalls = fetchSpy.mock.calls.filter((c: any[]) => c[0].includes("routine-custom-2") && c[1]?.method === "PATCH");
      expect(deactivateCalls.length).toBe(1);
      expect(reactivateCalls.length).toBe(1);
    });

    expect(fetchSpy.mock.calls.some((c: any[]) => c[1]?.method === "DELETE")).toBe(false);
    expect(fetchSpy.mock.calls.some((c: any[]) => c[0].includes("/routines/generate"))).toBe(false);
  });

  it("TC12: duplo envio no modal personalizado não dispara dois POSTs simultâneos", async () => {
    let resolvePost: (val: any) => void = () => {};
    fetchSpy.mockImplementation((url: string, init?: any) => {
      if (url.includes("/api/admin/financial/categories")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => mockCategoriesTree });
      }
      if (url.includes("/api/admin/financial/routines") && !init?.method) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ routines: [] }) });
      }
      if (url.endsWith("/api/admin/financial/routines") && init?.method === "POST") {
        return new Promise((resolve) => {
          resolvePost = resolve;
        });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    render(<ContasRecorrentesPage />);
    fireEvent.click(await screen.findByRole("button", { name: /\+ Nova conta recorrente/i }));

    fireEvent.change(screen.getByLabelText(/Categoria financeira/i), {
      target: { value: "cat-custom-sec" },
    });
    fireEvent.change(screen.getByLabelText(/Nome da conta/i), {
      target: { value: "Câmeras" },
    });
    fireEvent.change(screen.getByLabelText(/Valor mensal/i), {
      target: { value: "150" },
    });

    const submitBtn = screen.getByRole("button", { name: /criar rotina/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    const postCalls = fetchSpy.mock.calls.filter(
      (c: any[]) => c[0].endsWith("/api/admin/financial/routines") && c[1]?.method === "POST"
    );
    expect(postCalls.length).toBe(1);

    resolvePost({
      ok: true,
      status: 201,
      json: async () => ({ routine: mockCustomRoutine }),
    });
  });

  it("TC15: erros de validação possuem feedback visível sem chamar POST", async () => {
    setupFetch();
    render(<ContasRecorrentesPage />);

    fireEvent.click(await screen.findByRole("button", { name: /\+ Nova conta recorrente/i }));
    fireEvent.click(screen.getByRole("button", { name: /criar rotina/i }));

    expect(screen.getByRole("alert")).toHaveTextContent("Selecione uma categoria financeira.");
    const postCalls = fetchSpy.mock.calls.filter(
      (c: any[]) => c[0].endsWith("/api/admin/financial/routines") && c[1]?.method === "POST"
    );
    expect(postCalls.length).toBe(0);
  });

  it("TC16: acesso negado (403) não exibe botão '+ Nova conta recorrente'", async () => {
    fetchSpy.mockImplementation(async () => ({ ok: false, status: 403, json: async () => ({ error: "Forbidden" }) }));
    render(<ContasRecorrentesPage />);

    await waitFor(() => {
      expect(screen.getByText("Acesso Negado")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /\+ Nova conta recorrente/i })).not.toBeInTheDocument();
  });

  it("TC18: rotinas RECEIVABLE não aparecem como despesas em nenhuma seção", async () => {
    const receivableRoutine = {
      ...mockCustomRoutine,
      id: "routine-rec-1",
      kind: "RECEIVABLE",
      title: "Mensalidade VIP Recebível",
      category: { id: "cat-rev-01", code: "01.01", name: "Receita de Serviços" },
    };

    setupFetch([receivableRoutine, mockCustomRoutine]);
    render(<ContasRecorrentesPage />);

    await waitFor(() => {
      expect(screen.getByText("Alarme Verisure")).toBeInTheDocument();
    });
    expect(screen.queryByText("Mensalidade VIP Recebível")).not.toBeInTheDocument();
  });

  it("G1.1-02 (B, C, E): durante POST pendente bloqueia fechamento por ESC, Cancelar, Fechar diálogo e backdrop, fechando após sucesso", async () => {
    let resolvePost: (val: any) => void = () => {};
    fetchSpy.mockImplementation((url: string, init?: any) => {
      if (url.includes("/api/admin/financial/categories")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => mockCategoriesTree });
      }
      if (url.includes("/api/admin/financial/routines") && !init?.method) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ routines: [] }) });
      }
      if (url.endsWith("/api/admin/financial/routines") && init?.method === "POST") {
        return new Promise((resolve) => {
          resolvePost = resolve;
        });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    render(<ContasRecorrentesPage />);
    fireEvent.click(await screen.findByRole("button", { name: /\+ Nova conta recorrente/i }));

    fireEvent.change(screen.getByLabelText(/Categoria financeira/i), {
      target: { value: "cat-custom-sec" },
    });
    fireEvent.change(screen.getByLabelText(/Nome da conta/i), {
      target: { value: "Segurança 24h" },
    });
    fireEvent.change(screen.getByLabelText(/Valor mensal/i), {
      target: { value: "250" },
    });

    fireEvent.click(screen.getByRole("button", { name: /criar rotina/i }));

    const dialog = screen.getByRole("dialog", { name: /Nova Conta Recorrente/i });
    const cancelBtn = screen.getByRole("button", { name: /cancelar/i });
    const closeBtn = screen.getByRole("button", { name: /fechar diálogo/i });

    expect(cancelBtn).toBeDisabled();
    expect(closeBtn).toBeDisabled();

    // Tentar fechar via evento cancel (ESC) e clique no backdrop/botões durante POST pendente
    fireEvent(dialog, new Event("cancel", { bubbles: false, cancelable: true }));
    fireEvent.click(cancelBtn);
    fireEvent.click(closeBtn);
    fireEvent.click(dialog);

    // Modal deve permanecer aberto, impedindo abertura de nova instância
    expect(screen.getByRole("dialog", { name: /Nova Conta Recorrente/i })).toBeInTheDocument();

    // Concluir POST com sucesso -> modal fecha normalmente
    resolvePost({
      ok: true,
      status: 201,
      json: async () => ({ routine: mockCustomRoutine }),
    });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("G1.1-02 (D): erro na requisição libera a trava, exibe erro visível e permite nova tentativa", async () => {
    let callCount = 0;
    fetchSpy.mockImplementation(async (url: string, init?: any) => {
      if (url.includes("/api/admin/financial/categories")) {
        return { ok: true, status: 200, json: async () => mockCategoriesTree } as any;
      }
      if (url.includes("/api/admin/financial/routines") && !init?.method) {
        return { ok: true, status: 200, json: async () => ({ routines: [] }) } as any;
      }
      if (url.endsWith("/api/admin/financial/routines") && init?.method === "POST") {
        callCount += 1;
        if (callCount === 1) {
          return { ok: false, status: 500, json: async () => ({ message: "Falha temporária no servidor" }) } as any;
        }
        return { ok: true, status: 201, json: async () => ({ routine: mockCustomRoutine }) } as any;
      }
      return { ok: false, status: 404 } as any;
    });

    render(<ContasRecorrentesPage />);
    fireEvent.click(await screen.findByRole("button", { name: /\+ Nova conta recorrente/i }));

    fireEvent.change(screen.getByLabelText(/Categoria financeira/i), {
      target: { value: "cat-custom-sec" },
    });
    fireEvent.change(screen.getByLabelText(/Nome da conta/i), {
      target: { value: "Segurança Retry" },
    });
    fireEvent.change(screen.getByLabelText(/Valor mensal/i), {
      target: { value: "199" },
    });

    fireEvent.click(screen.getByRole("button", { name: /criar rotina/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Falha temporária no servidor");
    });

    // Modal permanece aberto e liberado para nova tentativa
    const retryBtn = screen.getByRole("button", { name: /criar rotina/i });
    expect(retryBtn).not.toBeDisabled();
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(callCount).toBe(2);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("G1.1-03: exibe aviso explícito para categoria personalizada inativa, preset ausente, preset inativa e permite folha ativa sob pai inativo", async () => {
    const categoriesWithEdgeCases = [
      {
        id: "cat-group-inactive",
        code: "03",
        name: "Grupo Inativo",
        classification: "FIXED_EXPENSE",
        parentCategoryId: null,
        isActive: false,
        depth: 0,
        isLeaf: false,
        children: [
          {
            id: "cat-301-inactive",
            code: "03.01",
            name: "Aluguel",
            classification: "FIXED_EXPENSE",
            parentCategoryId: "cat-group-inactive",
            isActive: false,
            depth: 1,
            isLeaf: true,
            children: [],
          },
          {
            id: "cat-active-under-inactive-parent",
            code: "03.50",
            name: "Manutenção Predial",
            classification: "FIXED_EXPENSE",
            parentCategoryId: "cat-group-inactive",
            isActive: true,
            depth: 1,
            isLeaf: true,
            children: [],
          },
          {
            id: "cat-inactive-custom",
            code: "03.98",
            name: "Categoria Custom Inativa",
            classification: "FIXED_EXPENSE",
            parentCategoryId: "cat-group-inactive",
            isActive: false,
            depth: 1,
            isLeaf: true,
            children: [],
          },
        ],
      },
    ];

    const routinesEdge = [
      {
        ...mockCustomRoutine,
        id: "r-preset-inactive",
        categoryId: "cat-301-inactive",
        title: "Aluguel Antigo",
        category: { id: "cat-301-inactive", code: "03.01", name: "Aluguel" },
      },
      {
        ...mockCustomRoutine,
        id: "r-preset-missing",
        categoryId: "cat-302-missing",
        title: "Água Antiga",
        category: { id: "cat-302-missing", code: "03.02", name: "Água" },
      },
      {
        ...mockCustomRoutine,
        id: "r-custom-inactive",
        categoryId: "cat-inactive-custom",
        title: "Assinatura Inativa",
        category: { id: "cat-inactive-custom", code: "03.98", name: "Categoria Custom Inativa" },
      },
    ];

    setupFetch(routinesEdge, categoriesWithEdgeCases);
    render(<ContasRecorrentesPage />);

    await waitFor(() => {
      expect(screen.getByText("Aluguel Antigo")).toBeInTheDocument();
      expect(screen.getByText("Água Antiga")).toBeInTheDocument();
      expect(screen.getByText("Assinatura Inativa")).toBeInTheDocument();
    });

    // Todas as 3 rotinas com categoria ausente/inativa (2 de preset + 1 custom) exibem aviso explícito
    expect(screen.getAllByText(/Categoria ausente ou inativa/i).length).toBe(3);

    // Folha ativa sob pai inativo continua selecionável no modal personalizado (paridade com backend)
    fireEvent.click(screen.getByRole("button", { name: /\+ Nova conta recorrente/i }));
    const select = screen.getByLabelText(/Categoria financeira/i) as HTMLSelectElement;
    const optionTexts = Array.from(select.options).map((o) => o.text);
    expect(optionTexts.some((t) => t.includes("03.50 — Manutenção Predial"))).toBe(true);
    expect(optionTexts.some((t) => t.includes("03.98 — Categoria Custom Inativa"))).toBe(false);
  });

  it("G1.1-04: Dialog possui nome acessível via aria-labelledby, botão único de fechar e ESC fecha quando não está salvando", async () => {
    setupFetch();
    render(<ContasRecorrentesPage />);

    fireEvent.click(await screen.findByRole("button", { name: /\+ Nova conta recorrente/i }));

    const dialog = screen.getByRole("dialog", { name: /Nova Conta Recorrente/i });
    expect(dialog).toHaveAttribute("aria-labelledby", "dialog-title");
    expect(screen.getAllByRole("button", { name: /fechar diálogo/i }).length).toBe(1);

    fireEvent(dialog, new Event("cancel", { bubbles: false, cancelable: true }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
