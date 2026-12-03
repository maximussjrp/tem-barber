"use client";

/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect */

import { useEffect, useState, useCallback } from "react";
import { PageShell } from "@/components/ui/AppShell";
import { Header } from "@/components/ui/Header";
import { KpiCard } from "@/components/ui/KpiCard";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";

type PayableItem = {
  id: string;
  type: "RELEASE" | "REVERSAL";
  amount: number;
  sourceKind: string;
  isHistoricalCorrection?: boolean;
  createdAt: string;
  description: string;
  customerName: string | null;
  baseAmount: number | null;
  rateLabel: string | null;
};

type CycleAdjustment = {
  id: string;
  type: string;
  amount: number;
  reason: string;
  createdAt: string;
};

type CurrentCycle = {
  id: string;
  cycleNumber: number;
  status: "OPEN" | "PAID";
  accumulatedCommission: number;
  netAdvances: number;
  remainingPayable: number;
  openedAt: string;
  payableItems: PayableItem[];
  adjustments?: CycleAdjustment[];
};

type AwaitingItem = {
  id: string;
  description: string;
  customerName: string | null;
  baseAmount: number;
  estimatedCommission: number;
  rateLabel: string | null;
  completedAt: string;
};

type AdvanceReversal = {
  id: string;
  amount: number;
  returnedAt: string;
  reason: string;
};

type AdvanceItem = {
  id: string;
  cycleId: string;
  amount: number;
  reversalsTotal: number;
  netAmount: number;
  paymentMethod: string;
  disbursedAt: string;
  notes: string | null;
  reversals: AdvanceReversal[];
};

type HistoricalCycle = {
  id: string;
  cycleNumber: number;
  status: string;
  grossCommission: number;
  advancesTotal: number;
  adjustmentsTotal: number;
  finalPayoutAmount: number;
  closedAt: string | null;
  paidAt: string | null;
};

type MemberCommissionsResponse = {
  currentCycle: CurrentCycle | null;
  accumulatedCommission: number;
  netAdvances: number;
  remainingPayable: number;
  paidTotal: number;
  awaitingCustomerPayment?: AwaitingItem[];
  historicalCycles: HistoricalCycle[];
  advances: AdvanceItem[];
};

function brl(value: number | string | null | undefined) {
  const n = Number(value || 0);
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatDate(isoStr: string | null | undefined) {
  if (!isoStr) return "-";
  try {
    return new Date(isoStr).toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return isoStr;
  }
}

function formatMethod(method: string | null | undefined) {
  if (!method) return "Não informado";
  switch (method) {
    case "PIX":
      return "PIX";
    case "CASH":
      return "Dinheiro";
    case "BANK_TRANSFER":
      return "Transferência";
    default:
      return method;
  }
}

export default function MemberComissoesPage() {
  const [data, setData] = useState<MemberCommissionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadCommissions = useCallback(async () => {
    try {
      setError(null);
      const res = await fetch("/api/member/commissions");
      if (!res.ok) {
        throw new Error("Não foi possível carregar as informações de comissão.");
      }
      const json = await res.json();
      setData(json);
    } catch (err: any) {
      setError(err.message || "Erro ao conectar ao servidor.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCommissions();
  }, [loadCommissions]);

  if (loading) {
    return (
      <>
        <Header
          title="Minhas comissões"
          subtitle="Acompanhe seus valores acumulados, adiantamentos e histórico de pagamentos."
          showMenuButton={false}
        />
        <PageShell className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-32 w-full rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-64 w-full rounded-xl" />
        </PageShell>
      </>
    );
  }

  if (error) {
    return (
      <>
        <Header
          title="Minhas comissões"
          subtitle="Acompanhe seus valores acumulados, adiantamentos e histórico de pagamentos."
          showMenuButton={false}
        />
        <PageShell className="space-y-4">
          <Card variant="danger" className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span role="alert" className="text-sm text-danger font-medium">
              {error}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={loadCommissions}>
              Tentar novamente
            </Button>
          </Card>
        </PageShell>
      </>
    );
  }

  const currentCycle = data?.currentCycle;
  const accumulated = data?.accumulatedCommission ?? 0;
  const netAdvances = data?.netAdvances ?? 0;
  const remaining = data?.remainingPayable ?? 0;
  const totalPaid = data?.paidTotal ?? 0;
  const awaitingItems = data?.awaitingCustomerPayment || [];
  const advances = data?.advances || [];
  const historicalCycles = data?.historicalCycles || [];

  return (
    <>
      <Header
        title="Minhas comissões"
        subtitle="Acompanhe seus valores acumulados, adiantamentos e histórico de pagamentos."
        showMenuButton={false}
      />

      <PageShell className="space-y-6">
        {/* Primary KPI Cards (Canonical Terminology) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            label="Comissões acumuladas"
            value={brl(accumulated)}
            sub="Liberadas no ciclo atual"
            icon={
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="1" x2="12" y2="23" />
                <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
              </svg>
            }
          />
          <KpiCard
            label="Adiantamentos"
            value={brl(netAdvances)}
            sub="Adiantamentos líquidos"
            icon={
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="23 6 13.5 15.5 8.5 10.5 1 18" />
                <polyline points="17 6 23 6 23 12" />
              </svg>
            }
          />
          <KpiCard
            label="Saldo a receber"
            value={brl(remaining)}
            sub={remaining < 0 ? "A compensar" : "Disponível para próximo pagamento"}
            highlight={remaining > 0}
            icon={
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="5" width="20" height="14" rx="2" />
                <line x1="2" y1="10" x2="22" y2="10" />
              </svg>
            }
          />
          <KpiCard
            label="Total pago"
            value={brl(totalPaid)}
            sub="Recebido em ciclos encerrados"
            icon={
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            }
          />
        </div>

        {/* Negative Balance Informational Box */}
        {remaining < 0 && (
          <Card className="p-4 border-warning/30 bg-warning-subtle space-y-1">
            <div className="text-sm font-semibold text-warning">
              Saldo a compensar em próximas comissões
            </div>
            <p className="text-xs text-text-secondary">
              Você possui um ajuste pendente decorrente de estorno ou adiantamento. Suas próximas comissões acumuladas irão compensar este valor automaticamente.
            </p>
          </Card>
        )}

        {/* Current State Section: EM APURAÇÃO */}
        <Card>
          <section aria-labelledby="current-cycle-heading">
            <div className="p-4 border-b border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <h2 id="current-cycle-heading" className="heading-3 text-text-primary">
                  Ciclo Atual
                </h2>
                <Badge variant="warning">EM APURAÇÃO</Badge>
              </div>
              <span className="text-xs text-text-muted">
                {currentCycle?.openedAt ? `Iniciado em ${formatDate(currentCycle.openedAt)}` : "Sem ciclo ativo"}
              </span>
            </div>

            {!currentCycle || currentCycle.payableItems.length === 0 ? (
              <div className="p-8 text-center text-sm text-text-muted">
                Você ainda não possui comissões acumuladas neste ciclo.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm" aria-label="Comissões do ciclo atual">
                  <thead className="bg-surface-raised text-text-secondary text-xs uppercase border-b border-border-subtle">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-semibold">Data</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Item / Serviço</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Cliente</th>
                      <th scope="col" className="px-4 py-3 font-semibold text-right">Base</th>
                      <th scope="col" className="px-4 py-3 font-semibold text-center">Regra</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Efeito Econômico</th>
                      <th scope="col" className="px-4 py-3 font-semibold text-right">Valor da Comissão</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {currentCycle.payableItems.map((item) => {
                      const isRelease = item.type === "RELEASE";

                      return (
                        <tr key={item.id} className="hover:bg-surface-hover transition-colors">
                          <td className="px-4 py-3 text-xs text-text-muted whitespace-nowrap">
                            {formatDate(item.createdAt)}
                          </td>
                          <td className="px-4 py-3 font-medium text-text-primary">
                            <div>{item.description}</div>
                            {item.isHistoricalCorrection && (
                              <Badge variant="warning" className="mt-1 text-[10px]">
                                Ajuste de ciclo anterior
                              </Badge>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-text-secondary">
                            {item.customerName || "-"}
                          </td>
                          <td className="px-4 py-3 text-xs text-right text-text-secondary whitespace-nowrap">
                            {item.baseAmount !== null ? brl(item.baseAmount) : "-"}
                          </td>
                          <td className="px-4 py-3 text-xs text-center text-text-muted whitespace-nowrap">
                            {item.rateLabel || "-"}
                          </td>
                          <td className="px-4 py-3 text-xs whitespace-nowrap">
                            {isRelease ? (
                              <Badge variant="success">Comissão adicionada</Badge>
                            ) : (
                              <Badge variant="danger">Comissão ajustada</Badge>
                            )}
                          </td>
                          <td
                            className={`px-4 py-3 text-sm font-bold text-right whitespace-nowrap ${
                              isRelease ? "text-success" : "text-danger"
                            }`}
                          >
                            {isRelease ? `+${brl(item.amount)}` : `-${brl(item.amount)}`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </Card>

        {/* Secondary Section: Awaiting Customer Payment */}
        {awaitingItems.length > 0 && (
          <Card className="p-5 space-y-3">
            <section aria-labelledby="awaiting-heading">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-border-subtle pb-3">
                <h2 id="awaiting-heading" className="heading-3 text-text-primary">
                  Aguardando pagamento do cliente
                </h2>
                <span className="text-xs text-text-muted">
                  {awaitingItems.length} item(ns)
                </span>
              </div>
              <p className="text-xs text-text-secondary pt-2">
                O serviço já foi realizado, mas a comissão entra no seu saldo somente após a confirmação do pagamento do cliente.
              </p>

              <div className="overflow-x-auto pt-3">
                <table className="w-full text-left text-xs" aria-label="Itens aguardando pagamento">
                  <thead className="bg-surface-raised text-text-muted uppercase border-b border-border-subtle">
                    <tr>
                      <th scope="col" className="p-2.5 font-semibold">Data</th>
                      <th scope="col" className="p-2.5 font-semibold">Serviço / Item</th>
                      <th scope="col" className="p-2.5 font-semibold">Cliente</th>
                      <th scope="col" className="p-2.5 font-semibold text-right">Valor Base</th>
                      <th scope="col" className="p-2.5 font-semibold text-center">Regra</th>
                      <th scope="col" className="p-2.5 font-semibold text-right">Comissão Estimada</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {awaitingItems.map((item) => (
                      <tr key={item.id} className="hover:bg-surface-hover">
                        <td className="p-2.5 text-text-muted">{formatDate(item.completedAt)}</td>
                        <td className="p-2.5 font-medium text-text-primary">{item.description}</td>
                        <td className="p-2.5 text-text-secondary">{item.customerName || "-"}</td>
                        <td className="p-2.5 text-right text-text-secondary">{brl(item.baseAmount)}</td>
                        <td className="p-2.5 text-center text-text-muted">{item.rateLabel || "-"}</td>
                        <td className="p-2.5 text-right font-semibold text-text-primary">
                          {brl(item.estimatedCommission)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </Card>
        )}

        {/* Read-Only Advances Section */}
        <Card className="p-5 space-y-3">
          <section aria-labelledby="advances-heading">
            <div className="flex items-center justify-between border-b border-border-subtle pb-3">
              <h2 id="advances-heading" className="heading-3 text-text-primary">
                Adiantamentos
              </h2>
              <span className="text-xs text-text-muted">
                {advances.length} adiantamento(s)
              </span>
            </div>

            {advances.length === 0 ? (
              <div className="py-4 text-center text-xs text-text-muted">
                Nenhum adiantamento registrado.
              </div>
            ) : (
              <div className="overflow-x-auto pt-2">
                <table className="w-full text-left text-xs" aria-label="Histórico de adiantamentos">
                  <thead className="bg-surface-raised text-text-muted uppercase border-b border-border-subtle">
                    <tr>
                      <th scope="col" className="p-2.5 font-semibold">Data</th>
                      <th scope="col" className="p-2.5 font-semibold">Tipo</th>
                      <th scope="col" className="p-2.5 font-semibold">Forma de Pagamento</th>
                      <th scope="col" className="p-2.5 font-semibold">Observações</th>
                      <th scope="col" className="p-2.5 font-semibold text-right">Valor Original</th>
                      <th scope="col" className="p-2.5 font-semibold text-right">Estorno</th>
                      <th scope="col" className="p-2.5 font-semibold text-right">Valor Líquido</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {advances.map((adv) => (
                      <tr key={adv.id} className="hover:bg-surface-hover">
                        <td className="p-2.5 text-text-muted">{formatDate(adv.disbursedAt)}</td>
                        <td className="p-2.5 font-medium text-text-primary">Adiantamento</td>
                        <td className="p-2.5 text-text-secondary">{formatMethod(adv.paymentMethod)}</td>
                        <td className="p-2.5 text-text-muted">{adv.notes || "-"}</td>
                        <td className="p-2.5 text-right font-medium text-text-secondary">{brl(adv.amount)}</td>
                        <td className="p-2.5 text-right font-medium text-danger">
                          {adv.reversalsTotal > 0 ? `-${brl(adv.reversalsTotal)}` : "-"}
                        </td>
                        <td className="p-2.5 text-right font-bold text-warning">{brl(adv.netAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </Card>

        {/* Payment History Section */}
        <Card className="p-5 space-y-3">
          <section aria-labelledby="history-heading">
            <div className="flex items-center justify-between border-b border-border-subtle pb-3">
              <h2 id="history-heading" className="heading-3 text-text-primary">
                Histórico de pagamentos
              </h2>
              <span className="text-xs text-text-muted">
                {historicalCycles.length} ciclo(s) encerrado(s)
              </span>
            </div>

            {historicalCycles.length === 0 ? (
              <div className="py-4 text-center text-xs text-text-muted">
                Nenhum histórico de pagamento disponível.
              </div>
            ) : (
              <div className="overflow-x-auto pt-2">
                <table className="w-full text-left text-xs" aria-label="Histórico de pagamentos liquidados">
                  <thead className="bg-surface-raised text-text-muted uppercase border-b border-border-subtle">
                    <tr>
                      <th scope="col" className="p-2.5 font-semibold">Data da Liquidação</th>
                      <th scope="col" className="p-2.5 font-semibold">Ciclo</th>
                      <th scope="col" className="p-2.5 font-semibold text-center">Status</th>
                      <th scope="col" className="p-2.5 font-semibold text-right">Comissões Acumuladas</th>
                      <th scope="col" className="p-2.5 font-semibold text-right">Adiantamentos Deduzidos</th>
                      <th scope="col" className="p-2.5 font-semibold text-right">Valor Pago</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {historicalCycles.map((cycle) => {
                      const isZeroClose = cycle.finalPayoutAmount === 0;

                      return (
                        <tr key={cycle.id} className="hover:bg-surface-hover">
                          <td className="p-2.5 text-text-muted">
                            {formatDate(cycle.paidAt || cycle.closedAt)}
                          </td>
                          <td className="p-2.5 font-medium text-text-primary">
                            Ciclo #{cycle.cycleNumber}
                          </td>
                          <td className="p-2.5 text-center">
                            {isZeroClose ? (
                              <Badge variant="neutral">Encerrado sem valor a pagar</Badge>
                            ) : (
                              <Badge variant="success">PAGO</Badge>
                            )}
                          </td>
                          <td className="p-2.5 text-right text-text-secondary">
                            {brl(cycle.grossCommission)}
                          </td>
                          <td className="p-2.5 text-right text-warning">
                            {cycle.advancesTotal > 0 ? `-${brl(cycle.advancesTotal)}` : "-"}
                          </td>
                          <td className="p-2.5 text-right font-bold text-success">
                            {isZeroClose ? "R$ 0,00" : brl(cycle.finalPayoutAmount)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </Card>
      </PageShell>
    </>
  );
}
