import { useState, useEffect, useCallback, useRef } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { Divider } from "@/components/ui/Divider";
import { Skeleton } from "@/components/ui/Skeleton";

interface CheckoutContextType {
  comanda: {
    id: string;
    status?: string;
    total: string;
    paidTotal: string;
    remainingTotal: string;
  };
  items: Array<{
    id?: string;
    type?: string;
    description: string;
    unitPrice: string;
    quantity: string;
    total?: string;
    status: string;
    executorId?: string | null;
  }>;
  operationalState?: "ACTIVE" | "AWAITING_PAYMENT" | "COMPLETED";
  canPayNow: boolean;
  canLeaveForCash: boolean;
  hasTeamPendingService: boolean;
}

interface Appointment {
  id: string;
  customer: { name: string };
}

/**
 * Checkout modal do profissional migrado para o Tem Barber Premium Design System.
 */
export function CheckoutModal({
  appointment,
  isOpen,
  onClose,
  onFinalize,
}: {
  appointment: Appointment;
  isOpen: boolean;
  onClose: () => void;
  onFinalize: (mode: "pay_now" | "leave_for_cash", method?: string) => Promise<void>;
}) {
  const [context, setContext] = useState<CheckoutContextType | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectedMethod, setSelectedMethod] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const submitLockRef = useRef(false);
  const requestSeqRef = useRef(0);

  const loadContext = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setContext(null);
    setError(null);
    try {
      const res = await fetch(`/api/member/agenda/${appointment.id}/checkout`);
      if (requestSeqRef.current !== seq) return;
      if (res.ok) {
        const ctx = await res.json();
        if (requestSeqRef.current !== seq) return;
        setContext(ctx);
      } else {
        const err = await res.json().catch(() => ({}));
        setError(err.message || "Erro ao carregar checkout.");
      }
    } catch {
      if (requestSeqRef.current !== seq) return;
      setError("Falha de conexão ao carregar checkout.");
    } finally {
      if (requestSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [appointment.id]);

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedMethod("");
      setContext(null);
      setError(null);
      loadContext();
    } else {
      requestSeqRef.current += 1;
      setContext(null);
      setError(null);
      setSelectedMethod("");
      setLoading(false);
    }
  }, [isOpen, loadContext]);

  const handleSafeClose = () => {
    if (submitting || submitLockRef.current) return;
    onClose();
  };

  const handlePayNow = async () => {
    if (submitLockRef.current || loading || !context) return;
    if (!selectedMethod) {
      setError("Selecione o método de pagamento.");
      return;
    }
    setError(null);
    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await onFinalize("pay_now", selectedMethod);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao finalizar atendimento.");
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleLeaveForCash = async () => {
    if (submitLockRef.current || loading || !context) return;
    setError(null);
    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await onFinalize("leave_for_cash");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao finalizar atendimento.");
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const footerContent =
    !loading && context ? (
    <div className="flex flex-col gap-2 w-full">
      {context.canPayNow ? (
        <>
          <Button
            type="button"
            variant="success"
            size="md"
            onClick={handlePayNow}
            isLoading={submitting}
            disabled={submitting}
            className="w-full font-semibold"
          >
            {submitting
              ? "Finalizando..."
              : `Receber R$ ${parseFloat(context.comanda.remainingTotal).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} e finalizar`}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleLeaveForCash}
            disabled={submitting}
            className="w-full"
          >
            {submitting ? "Finalizando..." : "Concluir e deixar para o caixa"}
          </Button>
        </>
      ) : (
        <Button
          type="button"
          variant="success"
          size="md"
          onClick={handleLeaveForCash}
          isLoading={submitting}
          disabled={submitting}
          className="w-full font-semibold"
        >
          {submitting ? "Finalizando..." : "Finalizar atendimento"}
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={handleSafeClose}
        disabled={submitting}
        className="w-full"
      >
        Cancelar
      </Button>
    </div>
  ) : !loading && error ? (
    <div className="flex flex-col gap-2 w-full">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleSafeClose}
        className="w-full"
      >
        Fechar
      </Button>
    </div>
  ) : undefined;

  return (
    <Dialog
      isOpen={isOpen}
      onClose={handleSafeClose}
      title="Finalizar Atendimento"
      description={appointment.customer.name}
      isCritical={submitting}
      footer={footerContent}
      className="max-w-md"
    >
      <div className="space-y-4">
        {loading ? (
          <div className="space-y-3 py-4">
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : context ? (
          <>
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-danger/30 bg-danger-subtle p-3 text-xs font-medium text-danger"
              >
                {error}
              </div>
            )}

            {/* Items */}
            {context.items.length > 0 && (
              <div>
                <p className="label text-text-muted mb-2">Itens</p>
                <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-raised p-3">
                  {context.items.map((item, idx) => (
                    <div key={`${item.id ?? item.description}-${idx}`} className="flex justify-between gap-2 text-xs text-text-secondary">
                      <span className="truncate">
                        {item.description}
                        {Number(item.quantity) > 1 && ` x${item.quantity}`}
                      </span>
                      <span className="shrink-0 font-medium text-text-primary">
                        R$ {parseFloat(item.unitPrice).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <Divider />

            {/* Totals */}
            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between">
                <span className="text-text-secondary">Total:</span>
                <span className="font-semibold text-text-primary">
                  R$ {parseFloat(context.comanda.total).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Já pago:</span>
                <span className="text-warning font-medium">
                  R$ {parseFloat(context.comanda.paidTotal).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between font-bold text-base pt-1">
                <span className="text-text-primary">Restante:</span>
                <span className="text-success">
                  R$ {parseFloat(context.comanda.remainingTotal).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            {/* Payment Methods Grid */}
            {context.canPayNow && (
              <div>
                <p className="label text-text-muted mb-2">Método de Pagamento</p>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { value: "CASH", label: "Dinheiro" },
                    { value: "PIX", label: "Pix" },
                    { value: "DEBIT", label: "Débito" },
                    { value: "CREDIT", label: "Crédito" },
                  ].map((method) => (
                    <button
                      key={method.value}
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        setError(null);
                        setSelectedMethod(method.value);
                      }}
                      className={`min-h-[44px] p-2.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                        selectedMethod === method.value
                          ? "border-brand bg-brand-subtle text-brand"
                          : "border-border-subtle bg-surface-raised text-text-secondary hover:bg-surface-hover hover:text-text-primary"
                      }`}
                    >
                      {method.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : error ? (
          <div
            role="alert"
            className="rounded-lg border border-danger/30 bg-danger-subtle p-4 text-xs font-medium text-danger text-center"
          >
            {error}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
