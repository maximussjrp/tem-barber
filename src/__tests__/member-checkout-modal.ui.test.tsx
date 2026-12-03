import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import React from "react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams("date=2026-12-03"),
}));

vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: {
      user: { id: "user-barber-1", name: "Barbeiro QA", role: "BARBER" },
    },
    status: "authenticated",
  }),
}));

import MemberAgendaPage from "@/app/member/agenda/page";

function makeAppointment(id: string, customerName: string, price: string) {
  return {
    id,
    dateTime: "2026-12-03T14:00:00.000Z",
    durationMin: 30,
    totalPrice: price,
    status: "CONFIRMED",
    bookingMode: "NORMAL",
    notes: null,
    customer: { id: `cust-${id}`, name: customerName, phone: "11999990000" },
    barber: { id: "user-barber-1", user: { name: "Barbeiro QA" } },
    member: { id: "user-barber-1", user: { name: "Barbeiro QA" } },
    services: [
      {
        serviceId: "svc-1",
        price,
        service: { id: "svc-1", name: "Corte Premium", durationMin: 30, price },
      },
    ],
  };
}

function makeCheckoutContext(id: string, total: string, canPayNow = true) {
  return {
    canPayNow,
    comanda: {
      id: `comanda-${id}`,
      total,
      paidTotal: "0.00",
      remainingTotal: total,
    },
    items: [
      {
        id: `item-${id}`,
        description: `Serviço ${id}`,
        quantity: 1,
        unitPrice: total,
        totalPrice: total,
      },
    ],
  };
}

describe("G3.1 - Member Checkout Modal (Parity & Dialog Lifecycle)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal() {
        this.setAttribute("open", "");
      };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function close() {
        this.removeAttribute("open");
      };
    }
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("1. não monta Dialogs ocultos na lista e evita colisão de IDs ao alternar entre 2 agendamentos", async () => {
    const appointments = [
      makeAppointment("appt-1", "Cliente Um", "50.00"),
      makeAppointment("appt-2", "Cliente Dois", "80.00"),
    ];

    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/member/agenda/appt-1/checkout")) {
        return { ok: true, json: async () => makeCheckoutContext("appt-1", "50.00") } as Response;
      }
      if (url.includes("/api/member/agenda/appt-2/checkout")) {
        return { ok: true, json: async () => makeCheckoutContext("appt-2", "80.00") } as Response;
      }
      if (url.includes("/api/member/agenda?")) {
        return { ok: true, json: async () => ({ appointments }) } as Response;
      }
      if (url.includes("/api/member/schedule-blocks")) {
        return { ok: true, json: async () => ({ blocks: [] }) } as Response;
      }
      if (url.includes("/api/member/services")) {
        return { ok: true, json: async () => ({ services: [] }) } as Response;
      }
      return { ok: true, json: async () => ({}) } as Response;
    }) as typeof fetch;

    render(<MemberAgendaPage />);

    expect(await screen.findByText("Cliente Um")).toBeInTheDocument();
    expect(screen.getByText("Cliente Dois")).toBeInTheDocument();

    // Nenhum dialog oculto montado inicialmente
    expect(document.querySelectorAll("dialog").length).toBe(0);
    expect(document.querySelectorAll("#dialog-title").length).toBe(0);

    const finalizeButtons = screen.getAllByRole("button", { name: "Finalizar atendimento" });
    expect(finalizeButtons).toHaveLength(2);

    // Abre o checkout do primeiro agendamento
    fireEvent.click(finalizeButtons[0]);
    expect(await screen.findByText("Serviço appt-1")).toBeInTheDocument();
    expect(document.querySelectorAll("dialog").length).toBe(1);
    expect(document.querySelectorAll("#dialog-title").length).toBe(1);
    expect(document.querySelectorAll("#dialog-description").length).toBe(1);

    // Fecha e abre o segundo agendamento -> sem dados obsoletos do primeiro
    const firstDialog = document.querySelector("dialog")!;
    fireEvent.click(within(firstDialog).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => {
      expect(document.querySelectorAll("dialog").length).toBe(0);
    });

    fireEvent.click(finalizeButtons[1]);
    expect(await screen.findByText("Serviço appt-2")).toBeInTheDocument();
    expect(screen.queryByText("Serviço appt-1")).not.toBeInTheDocument();
    expect(document.querySelectorAll("dialog").length).toBe(1);
    expect(document.querySelectorAll("#dialog-title").length).toBe(1);
  });

  it("2. não exibe footer financeiro durante loading ou erro de carregamento", async () => {
    const appointments = [makeAppointment("appt-err-load", "Cliente Load", "60.00")];
    let resolveCtx!: (value: Response) => void;

    global.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/member/agenda/appt-err-load/checkout")) {
        return new Promise<Response>((resolve) => {
          resolveCtx = resolve;
        });
      }
      if (url.includes("/api/member/agenda?")) {
        return Promise.resolve({ ok: true, json: async () => ({ appointments }) } as Response);
      }
      if (url.includes("/api/member/schedule-blocks")) {
        return Promise.resolve({ ok: true, json: async () => ({ blocks: [] }) } as Response);
      }
      if (url.includes("/api/member/services")) {
        return Promise.resolve({ ok: true, json: async () => ({ services: [] }) } as Response);
      }
      return Promise.resolve({ ok: true, json: async () => ({}) } as Response);
    }) as typeof fetch;

    render(<MemberAgendaPage />);
    const btn = await screen.findByRole("button", { name: "Finalizar atendimento" });
    fireEvent.click(btn);

    // Durante loading, não pode renderizar botões financeiros no footer
    await waitFor(() => {
      expect(document.querySelectorAll("dialog").length).toBe(1);
    });
    expect(screen.queryByRole("button", { name: /Receber/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Concluir e deixar para o caixa/i })).not.toBeInTheDocument();

    // Resolve com erro HTTP 500 ao carregar contexto
    resolveCtx({
      ok: false,
      status: 500,
      json: async () => ({ message: "Falha ao carregar comanda." }),
    } as Response);

    expect(await screen.findByRole("alert")).toHaveTextContent("Falha ao carregar comanda.");
    expect(screen.queryByRole("button", { name: /Receber/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fechar" })).toBeInTheDocument();
  });

  it("3. lista propaga erro HTTP e falha de conexão, preserva método selecionado e permite retry até sucesso sem duplo envio", async () => {
    const appointments = [makeAppointment("appt-list-retry", "Cliente Lista", "75.00")];
    let postAttempt = 0;
    let resolvePendingPost!: (value: Response) => void;

    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/member/agenda/appt-list-retry/checkout")) {
        if (init?.method === "POST") {
          postAttempt += 1;
          if (postAttempt === 1) {
            return {
              ok: false,
              status: 422,
              json: async () => ({ message: "Caixa fechado no momento." }),
            } as Response;
          }
          if (postAttempt === 2) {
            throw new Error("Network failure");
          }
          return new Promise<Response>((resolve) => {
            resolvePendingPost = resolve;
          });
        }
        return { ok: true, json: async () => makeCheckoutContext("appt-list-retry", "75.00", true) } as Response;
      }
      if (url.includes("/api/member/agenda?")) {
        return { ok: true, json: async () => ({ appointments }) } as Response;
      }
      if (url.includes("/api/member/schedule-blocks")) {
        return { ok: true, json: async () => ({ blocks: [] }) } as Response;
      }
      if (url.includes("/api/member/services")) {
        return { ok: true, json: async () => ({ services: [] }) } as Response;
      }
      return { ok: true, json: async () => ({}) } as Response;
    }) as typeof fetch;

    render(<MemberAgendaPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Finalizar atendimento" }));

    const pixBtn = await screen.findByRole("button", { name: "Pix" });
    fireEvent.click(pixBtn);

    const payBtn = screen.getByRole("button", { name: /Receber R\$ 75,00 e finalizar/i });

    // Tentativa 1: HTTP 422 -> modal permanece aberto, erro visível, método Pix preservado
    fireEvent.click(payBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent("Caixa fechado no momento.");
    expect(document.querySelectorAll("dialog").length).toBe(1);
    expect(pixBtn.className).toContain("border-brand");

    // Tentativa 2: falha de conexão -> modal permanece aberto, erro visível
    fireEvent.click(screen.getByRole("button", { name: /Receber R\$ 75,00 e finalizar/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Network failure");
    expect(document.querySelectorAll("dialog").length).toBe(1);

    // Tentativa 3: pendente + clique duplo bloqueado + cancelar bloqueado durante submissão
    const retryBtn = screen.getByRole("button", { name: /Receber R\$ 75,00 e finalizar/i });
    fireEvent.click(retryBtn);
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(postAttempt).toBe(3);
    });

    // Cancelar desabilitado e não fecha enquanto pendente
    const cancelBtn = within(document.querySelector("dialog")!).getByRole("button", { name: "Cancelar" });
    expect(cancelBtn).toBeDisabled();
    fireEvent.click(cancelBtn);
    expect(document.querySelectorAll("dialog").length).toBe(1);

    // Sucesso fecha modal e mostra banner de sucesso
    resolvePendingPost({
      ok: true,
      status: 200,
      json: async () => ({ message: "Atendimento finalizado e pagamento registrado." }),
    } as Response);

    await waitFor(() => {
      expect(document.querySelectorAll("dialog").length).toBe(0);
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Atendimento finalizado e pagamento registrado.");
  });

  it("4. grade propaga erro HTTP dentro do checkout, mantém modal aberto e conclui após retry", async () => {
    const appointments = [makeAppointment("appt-grid-1", "Cliente Grade", "90.00")];
    let gridPostCount = 0;

    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/member/agenda/appt-grid-1/checkout")) {
        if (init?.method === "POST") {
          gridPostCount += 1;
          if (gridPostCount === 1) {
            return {
              ok: false,
              status: 500,
              json: async () => ({ message: "Erro interno ao registrar pagamento." }),
            } as Response;
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true }),
          } as Response;
        }
        return { ok: true, json: async () => makeCheckoutContext("appt-grid-1", "90.00", false) } as Response;
      }
      if (url.includes("/api/member/agenda?")) {
        return { ok: true, json: async () => ({ appointments }) } as Response;
      }
      if (url.includes("/api/member/schedule-blocks")) {
        return { ok: true, json: async () => ({ blocks: [] }) } as Response;
      }
      if (url.includes("/api/member/services")) {
        return { ok: true, json: async () => ({ services: [] }) } as Response;
      }
      return { ok: true, json: async () => ({}) } as Response;
    }) as typeof fetch;

    render(<MemberAgendaPage />);
    expect(await screen.findByText("Cliente Grade")).toBeInTheDocument();

    // Alterna para visualização em Grade
    fireEvent.click(screen.getByRole("button", { name: "Grade" }));

    // Clica no card do cliente na grade e depois em "Abrir Atendimento" para abrir checkout
    const gridCard = await screen.findByText("Cliente Grade");
    fireEvent.click(gridCard);
    const openCheckoutBtn = await screen.findByRole("button", { name: "Abrir Atendimento" });
    fireEvent.click(openCheckoutBtn);

    // No modo canPayNow=false, o footer mostra "Finalizar atendimento" dentro do dialog
    await waitFor(() => {
      expect(document.querySelectorAll("dialog").length).toBe(1);
    });
    const dialog = document.querySelector("dialog")!;
    const finalizeInDialog = Array.from(dialog.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Finalizar atendimento")
    )!;
    expect(finalizeInDialog).toBeTruthy();

    // Tentativa 1: erro HTTP -> modal permanece aberto com alerta
    fireEvent.click(finalizeInDialog);
    expect(await screen.findByRole("alert")).toHaveTextContent("Erro interno ao registrar pagamento.");
    expect(document.querySelectorAll("dialog").length).toBe(1);

    // Tentativa 2: sucesso -> modal fecha
    fireEvent.click(finalizeInDialog);
    await waitFor(() => {
      expect(document.querySelectorAll("dialog").length).toBe(0);
    });
    expect(gridPostCount).toBe(2);
  });
});
