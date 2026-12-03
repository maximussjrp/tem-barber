import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { PaymentModal } from "@/components/admin/comanda/PaymentModal";
import { TitleDetailModal } from "@/components/admin/financial/TitleDetailModal";
import { todayIsoBR, shiftDateISO, formatDateBR } from "@/lib/time-utils";

describe("UX1.2 PaymentModal Effective Date UI Tests", () => {
  const today = todayIsoBR();
  const yesterday = shiftDateISO(today, -1);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exibe a pergunta de data efetiva quando a comanda é de um dia anterior", () => {
    render(
      <PaymentModal
        remainingTotal={100}
        busy={false}
        canBackdatePayment={true}
        serviceDate={yesterday}
        onPay={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText("Quando o cliente realmente pagou?")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`Atendimento: ${formatDateBR(yesterday)}`))).toBeInTheDocument();
    expect(screen.getByLabelText(/Recebi hoje/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Recebi em outra data/i)).toBeInTheDocument();
  });

  it("seleciona 'Recebi hoje' por padrão e exibe a data atual no resumo", () => {
    render(
      <PaymentModal
        remainingTotal={100}
        busy={false}
        canBackdatePayment={true}
        serviceDate={yesterday}
        onPay={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const radioToday = screen.getByLabelText(/Recebi hoje/i) as HTMLInputElement;
    expect(radioToday.checked).toBe(true);

    const summary = screen.getByText(new RegExp(`Hoje \\(${formatDateBR(today)}\\)`));
    expect(summary).toBeInTheDocument();
  });

  it("ao selecionar 'Recebi em outra data', exibe campo de data com valor inicial de ontem", async () => {
    render(
      <PaymentModal
        remainingTotal={100}
        busy={false}
        canBackdatePayment={true}
        serviceDate={yesterday}
        onPay={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const radioCustom = screen.getByLabelText(/Recebi em outra data/i);
    fireEvent.click(radioCustom);

    const dateInput = screen.getByLabelText(/Data efetiva do pagamento/i) as HTMLInputElement;
    expect(dateInput).toBeInTheDocument();
    expect(dateInput.value).toBe(yesterday);
    expect(dateInput.max).toBe(today);

    // Resumo atualizado com indicador de retroativo
    expect(screen.getByText(new RegExp(`${formatDateBR(yesterday)} \\(Retroativo\\)`))).toBeInTheDocument();
  });

  it("para comanda do mesmo dia, não exibe pergunta invasiva, mas permite alteração opcional", () => {
    render(
      <PaymentModal
        remainingTotal={100}
        busy={false}
        canBackdatePayment={true}
        serviceDate={today}
        onPay={vi.fn()}
        onClose={vi.fn()}
      />
    );

    // Não deve poluir com a pergunta invasiva
    expect(screen.queryByText("Quando o cliente realmente pagou?")).not.toBeInTheDocument();

    // Deve exibir indicação de pagamento hoje com botão de alterar
    expect(screen.getByText("Alterar data do recebimento")).toBeInTheDocument();

    // Clicar em alterar abre o seletor de data
    fireEvent.click(screen.getByText("Alterar data do recebimento"));
    expect(screen.getByLabelText(/Data efetiva do recebimento/i)).toBeInTheDocument();
  });

  it("não exibe seletor de data quando o valor pago for zero (ex: fechamento 100% dívida)", () => {
    render(
      <PaymentModal
        remainingTotal={100}
        busy={false}
        canManageDebt={true}
        canBackdatePayment={true}
        serviceDate={yesterday}
        onPay={vi.fn()}
        onClose={vi.fn()}
      />
    );

    // Altera o valor de pagamento para 0 (100% dívida)
    const amountInput = screen.getByLabelText(/Valor Aplicado à Venda/i);
    fireEvent.change(amountInput, { target: { value: "0" } });

    expect(screen.queryByTestId("payment-effective-date-section")).not.toBeInTheDocument();
  });

  it("bloqueia pagamento em DINHEIRO (CASH) retroativo com alerta contextual e desativa botão de confirmação", () => {
    render(
      <PaymentModal
        remainingTotal={100}
        busy={false}
        canBackdatePayment={true}
        serviceDate={yesterday}
        onPay={vi.fn()}
        onClose={vi.fn()}
      />
    );

    // Seleciona dinheiro
    const methodSelect = screen.getByLabelText(/Forma de Pagamento/i);
    fireEvent.change(methodSelect, { target: { value: "CASH" } });

    // Seleciona data retroativa
    fireEvent.click(screen.getByLabelText(/Recebi em outra data/i));

    // Alerta contextual de caixa deve estar visível
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText(/Pagamentos em dinheiro não podem ser lançados em datas retroativas/i)).toBeInTheDocument();

    // Botão de envio desativado
    const submitBtn = screen.getByRole("button", { name: /Confirmar e Finalizar/i });
    expect(submitBtn).toBeDisabled();
  });

  it("desabilita escolha de data retroativa se usuário não tiver permissão gerencial", () => {
    render(
      <PaymentModal
        remainingTotal={100}
        busy={false}
        canBackdatePayment={false}
        serviceDate={yesterday}
        onPay={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const radioCustom = screen.getByLabelText(/Recebi em outra data/i) as HTMLInputElement;
    expect(radioCustom.disabled).toBe(true);
    expect(screen.getByText(/Apenas gerentes\/proprietários/i)).toBeInTheDocument();
  });

  it("envia paidAt corretamente no payload de onPay ao confirmar recebimento retroativo", async () => {
    const onPayMock = vi.fn().mockResolvedValue(undefined);

    render(
      <PaymentModal
        remainingTotal={100}
        busy={false}
        canBackdatePayment={true}
        serviceDate={yesterday}
        onPay={onPayMock}
        onClose={vi.fn()}
      />
    );

    // Escolhe PIX e data de ontem
    const methodSelect = screen.getByLabelText(/Forma de Pagamento/i);
    fireEvent.change(methodSelect, { target: { value: "PIX" } });
    fireEvent.click(screen.getByLabelText(/Recebi em outra data/i));

    const submitBtn = screen.getByRole("button", { name: /Confirmar e Finalizar/i });
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(onPayMock).toHaveBeenCalledTimes(1);
    });

    const [payload, options] = onPayMock.mock.calls[0];
    expect(payload).toEqual([
      { method: "PIX", amount: "100.00", paidAt: yesterday },
    ]);
    expect(options.paidAt).toBe(yesterday);
  });

  it("TC-G2-07/08/09: apagar a data no atendimento do mesmo dia exibe erro explícito, não faz fallback silencioso e oferece ação consciente 'Usar data de hoje'", () => {
    const onPayMock = vi.fn().mockResolvedValue(undefined);

    render(
      <PaymentModal
        remainingTotal={100}
        busy={false}
        canBackdatePayment={true}
        serviceDate={today}
        onPay={onPayMock}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Alterar data do recebimento/i }));
    const dateInput = screen.getByLabelText(/Data efetiva do recebimento/i) as HTMLInputElement;

    // Usuário apaga a data
    fireEvent.change(dateInput, { target: { value: "" } });

    // Regra crítica: NÃO substitui silenciosamente por hoje
    expect(dateInput.value).toBe("");
    expect(screen.getByRole("alert")).toHaveTextContent(/Informe a data do recebimento/i);
    expect(screen.getByRole("button", { name: /Confirmar e Finalizar/i })).toBeDisabled();
    expect(onPayMock).not.toHaveBeenCalled();

    // Ação consciente para restaurar hoje
    fireEvent.click(screen.getByRole("button", { name: /Usar data de hoje/i }));
    expect(dateInput.value).toBe(today);
    expect(screen.queryByText(/Informe a data do recebimento/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Confirmar e Finalizar/i })).not.toBeDisabled();
  });

  it("TC-G2-06: data futura exibe erro explícito e bloqueia confirmação", () => {
    const futureDate = "2099-12-31";
    render(
      <PaymentModal
        remainingTotal={100}
        busy={false}
        canBackdatePayment={true}
        serviceDate={today}
        onPay={vi.fn()}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Alterar data do recebimento/i }));
    const dateInput = screen.getByLabelText(/Data efetiva do recebimento/i) as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: futureDate } });

    expect(screen.getByRole("alert")).toHaveTextContent(/não pode ser no futuro/i);
    expect(screen.getByRole("button", { name: /Confirmar e Finalizar/i })).toBeDisabled();
  });

  it("FIX-G2.1-03: resumo inferior exibe 'Data não informada', 'Data inválida (futura)', data retroativa e mantém alerta ao ocultar seletor", () => {
    render(
      <PaymentModal
        remainingTotal={100}
        busy={false}
        canBackdatePayment={true}
        serviceDate={today}
        onPay={vi.fn()}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Alterar data do recebimento/i }));
    const dateInput = screen.getByLabelText(/Data efetiva do recebimento/i) as HTMLInputElement;

    // 1. Vazio -> resumo mostra "Data não informada" (nunca "Hoje")
    fireEvent.change(dateInput, { target: { value: "" } });
    expect(screen.getByText("Data não informada")).toBeInTheDocument();

    // Ocultar seletor com data inválida mantém alerta visível
    fireEvent.click(screen.getByRole("button", { name: /Ocultar alteração de data/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Informe a data do recebimento/i);
    expect(screen.getByRole("button", { name: /Usar data de hoje/i })).toBeInTheDocument();

    // Reabrir seletor e testar data futura
    fireEvent.click(screen.getByRole("button", { name: /Alterar data do recebimento/i }));
    const reopenedInput = screen.getByLabelText(/Data efetiva do recebimento/i) as HTMLInputElement;
    fireEvent.change(reopenedInput, { target: { value: "2099-12-31" } });
    expect(screen.getAllByText(/Data inválida \(futura\)/i).length).toBeGreaterThanOrEqual(1);

    // 3. Retroativa válida -> resumo mostra data + "(Retroativo)"
    fireEvent.change(reopenedInput, { target: { value: yesterday } });
    expect(screen.getByText(`${formatDateBR(yesterday)} (Retroativo)`)).toBeInTheDocument();
  });

  it("FIX-G2.1-03: botão 'Usar data de hoje' respeita busy=true durante submissão", () => {
    const { rerender } = render(
      <PaymentModal
        remainingTotal={100}
        busy={false}
        canBackdatePayment={true}
        serviceDate={today}
        onPay={vi.fn()}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Alterar data do recebimento/i }));
    fireEvent.change(screen.getByLabelText(/Data efetiva do recebimento/i), { target: { value: "" } });

    rerender(
      <PaymentModal
        remainingTotal={100}
        busy={true}
        canBackdatePayment={true}
        serviceDate={today}
        onPay={vi.fn()}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: /Usar data de hoje/i })).toBeDisabled();
  });
});

describe("FIX-G2.1-04 — TitleDetailModal Baixa Financeira (Cenários A–I)", () => {
  const today = todayIsoBR();
  const yesterday = (() => {
    const [y, m, d] = today.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d - 1));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
  })();

  const mockDetail = {
    id: "title-rec-1",
    barbershopId: "b-1",
    kind: "RECEIVABLE",
    title: "Mensalidade QA",
    description: null,
    originalAmount: "150.00",
    issuedOn: `${today}T00:00:00.000Z`,
    dueOn: `${today}T00:00:00.000Z`,
    cancelledAt: null,
    cancelReason: null,
    category: { id: "cat-1", code: "01.01", name: "Serviços", classification: "REVENUE" },
    derivedStatus: "OPEN",
    settledPrincipal: "0.00",
    outstandingPrincipal: "150.00",
    activeSettlements: [],
    settlements: [],
    events: [],
  };

  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(global, "fetch") as unknown as ReturnType<typeof vi.spyOn>;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("A–G: data vazia permanece vazia, exibe alerta, bloqueia envio, bloqueia futura e restaura hoje via ação explícita", async () => {
    fetchSpy.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockDetail,
    } as Response);

    render(
      <TitleDetailModal
        isOpen={true}
        titleId="title-rec-1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
        leafCategories={[]}
      />
    );

    fireEvent.click(await screen.findByRole("button", { name: /Dar Baixa \/ Quitar/i }));

    const dateInput = screen.getByLabelText(/Data do Recebimento/i) as HTMLInputElement;
    const submitBtn = screen.getByRole("button", { name: /Confirmar Baixa/i });

    // A, B, C, D: apagar data -> permanece vazia, exibe alerta, bloqueia botão e não envia POST
    fireEvent.change(dateInput, { target: { value: "" } });
    expect(dateInput.value).toBe("");
    expect(screen.getByRole("alert")).toHaveTextContent(/Informe a data do recebimento/i);
    expect(submitBtn).toBeDisabled();

    // E: data futura -> bloqueada com alerta
    fireEvent.change(dateInput, { target: { value: "2099-12-31" } });
    expect(screen.getByRole("alert")).toHaveTextContent(/não pode ser futura/i);
    expect(submitBtn).toBeDisabled();

    // F, G: ação explícita "Usar data de hoje" restaura corretamente
    fireEvent.click(screen.getByRole("button", { name: /Usar data de hoje/i }));
    expect(dateInput.value).toBe(today);
    expect(submitBtn).not.toBeDisabled();

    const postCalls = fetchSpy.mock.calls.filter((c: unknown[]) => String(c[0]).includes("/settlements"));
    expect(postCalls.length).toBe(0);
  });

  it("H & I: envia settledOn com a data civil escolhida e mantém proteção contra duplo envio", async () => {
    let resolvePost: (val: Response) => void = () => {};
    fetchSpy.mockImplementation((url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes("/settlements") && init?.method === "POST") {
        return new Promise((resolve) => {
          resolvePost = resolve;
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => mockDetail,
      } as Response);
    });

    render(
      <TitleDetailModal
        isOpen={true}
        titleId="title-rec-1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
        leafCategories={[]}
      />
    );

    fireEvent.click(await screen.findByRole("button", { name: /Dar Baixa \/ Quitar/i }));
    const dateInput = screen.getByLabelText(/Data do Recebimento/i) as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: yesterday } });

    const submitBtn = screen.getByRole("button", { name: /Confirmar Baixa/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    await waitFor(() => {
      const postCalls = fetchSpy.mock.calls.filter(
        (c: unknown[]) =>
          String(c[0]).includes("/settlements") &&
          (c[1] as RequestInit | undefined)?.method === "POST"
      );
      expect(postCalls.length).toBe(1);
      const body = JSON.parse(String((postCalls[0][1] as RequestInit | undefined)?.body));
      expect(body.settledOn).toBe(yesterday);
    });

    resolvePost({
      ok: true,
      status: 201,
      json: async () => ({ settlement: { id: "s-1" } }),
    } as Response);
  });
});
