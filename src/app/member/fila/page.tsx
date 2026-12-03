"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Header } from "@/components/ui/Header";
import { PageShell } from "@/components/ui/AppShell";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Dialog } from "@/components/ui/Dialog";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";

type EntryStatus =
  | "WAITING"
  | "CALLED"
  | "FIT_IN_CREATED"
  | "IN_SERVICE"
  | "COMPLETED"
  | "SKIPPED"
  | "NO_SHOW"
  | "MOVED_TO_END"
  | "CANCELED_BY_CUSTOMER"
  | "CANCELED_BY_SHOP"
  | "EXPIRED";

interface WaitlistEntry {
  id: string;
  customerName: string;
  maskedPhone: string;
  serviceName: string | null;
  preferredMemberName: string | null;
  queueNumber: number;
  currentPosition: number | null;
  status: EntryStatus;
  joinedAt: string;
  calledByMemberId: string | null;
}

interface MemberWaitlistResponse {
  currentMemberId: string | null;
  session: {
    id: string;
    status: "OPEN" | "PAUSED" | "CLOSED";
    entries: WaitlistEntry[];
  } | null;
  summary: {
    total: number;
    waiting: number;
  };
}

function getErrorMessage(payload: unknown, fallback: string) {
  if (!payload || typeof payload !== "object") return fallback;
  const data = payload as { error?: unknown; message?: unknown };
  if (typeof data.message === "string") return data.message;
  if (typeof data.error === "string") return data.error;
  return fallback;
}

const VALID_WAITLIST_ENTRY_STATUSES = new Set<EntryStatus>([
  "WAITING",
  "CALLED",
  "FIT_IN_CREATED",
  "IN_SERVICE",
  "COMPLETED",
  "SKIPPED",
  "NO_SHOW",
  "MOVED_TO_END",
  "CANCELED_BY_CUSTOMER",
  "CANCELED_BY_SHOP",
  "EXPIRED",
]);

function isValidWaitlistEntry(entry: unknown): entry is WaitlistEntry {
  if (!entry || typeof entry !== "object") return false;
  const e = entry as Record<string, unknown>;
  if (typeof e.id !== "string" || e.id.trim().length === 0) return false;
  if (typeof e.customerName !== "string") return false;
  if (typeof e.maskedPhone !== "string") return false;
  if (e.serviceName !== null && typeof e.serviceName !== "string") return false;
  if (e.preferredMemberName !== null && typeof e.preferredMemberName !== "string") return false;
  if (typeof e.queueNumber !== "number" || !Number.isInteger(e.queueNumber) || e.queueNumber < 0) return false;
  if (
    e.currentPosition !== null &&
    (typeof e.currentPosition !== "number" || !Number.isInteger(e.currentPosition) || e.currentPosition < 0)
  ) {
    return false;
  }
  if (typeof e.status !== "string" || !VALID_WAITLIST_ENTRY_STATUSES.has(e.status as EntryStatus)) return false;
  if (typeof e.joinedAt !== "string") return false;
  if (e.calledByMemberId !== undefined && e.calledByMemberId !== null && typeof e.calledByMemberId !== "string") {
    return false;
  }
  return true;
}

function isValidWaitlistResponse(payload: unknown): payload is MemberWaitlistResponse {
  if (!payload || typeof payload !== "object") return false;
  const obj = payload as Record<string, unknown>;
  if (!("session" in obj) || !("summary" in obj)) return false;
  if (obj.currentMemberId !== undefined && obj.currentMemberId !== null && typeof obj.currentMemberId !== "string") {
    return false;
  }
  if (!obj.summary || typeof obj.summary !== "object") return false;
  const summary = obj.summary as Record<string, unknown>;
  if (typeof summary.total !== "number" || !Number.isInteger(summary.total) || summary.total < 0) return false;
  if (typeof summary.waiting !== "number" || !Number.isInteger(summary.waiting) || summary.waiting < 0) return false;
  if (obj.session !== null) {
    if (!obj.session || typeof obj.session !== "object") return false;
    const session = obj.session as Record<string, unknown>;
    if (typeof session.id !== "string" || session.id.trim().length === 0) return false;
    if (session.status !== "OPEN" && session.status !== "PAUSED" && session.status !== "CLOSED") {
      return false;
    }
    if (!Array.isArray(session.entries)) return false;
    if (!session.entries.every(isValidWaitlistEntry)) return false;
  }
  return true;
}

export default function MemberWaitlistPage() {
  const [data, setData] = useState<MemberWaitlistResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [calling, setCalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [mismatchModal, setMismatchModal] = useState<{
    preferredMemberName: string;
  } | null>(null);
  const [noShowModal, setNoShowModal] = useState<{
    entryId: string;
    customerName: string;
  } | null>(null);
  const noShowSubmittingRef = useRef(false);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const loadWaitlist = useCallback(async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = ++requestSeqRef.current;

    try {
      const response = await fetch("/api/member/waitlist", {
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);

      if (requestSeqRef.current !== seq) return;

      if (!response.ok) {
        throw new Error(getErrorMessage(payload, "Não foi possível carregar a fila."));
      }

      if (!isValidWaitlistResponse(payload)) {
        throw new Error("Resposta inválida ao carregar a fila.");
      }

      setData(payload);
      setError(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (requestSeqRef.current !== seq) return;
      setData(null);
      setError(err instanceof Error ? err.message : "Não foi possível carregar a fila.");
    } finally {
      if (requestSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => loadWaitlist());
    const interval = window.setInterval(() => {
      void loadWaitlist();
    }, 15000);
    return () => {
      window.clearInterval(interval);
      abortControllerRef.current?.abort();
      requestSeqRef.current += 1;
    };
  }, [loadWaitlist]);

  async function handleCallNext(confirmPreferredMismatch = false) {
    setCalling(true);
    setError(null);
    setSuccess(null);

    try {
      const response = await fetch("/api/member/waitlist/call-next", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmPreferredMismatch }),
      });

      const payload = await response.json().catch(() => null);

      if (response.status === 409 && payload?.error === "PREFERRED_MEMBER_MISMATCH") {
        setMismatchModal({
          preferredMemberName: payload.preferredMember?.name ?? "outro profissional",
        });
        return;
      }

      if (!response.ok) {
        throw new Error(getErrorMessage(payload, "Não foi possível chamar o próximo cliente."));
      }

      setMismatchModal(null);
      setSuccess("Cliente chamado. Confirme a presença antes de iniciar o atendimento.");
      window.setTimeout(() => setSuccess(null), 5000);
      await loadWaitlist();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível chamar o próximo cliente.");
    } finally {
      setCalling(false);
    }
  }

  async function handleEntryAction(entryId: string, action: "start-service" | "pass-turn" | "no-show") {
    if (action === "no-show") {
      if (noShowSubmittingRef.current) return;
      noShowSubmittingRef.current = true;
    }
    setCalling(true);
    setError(null);
    try {
      const response = await fetch(`/api/member/waitlist/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryId }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(getErrorMessage(payload, "Não foi possível atualizar a entrada."));
      if (action === "no-show") setNoShowModal(null);
      setSuccess(
        action === "start-service"
          ? "Atendimento criado na sua agenda com sucesso."
          : action === "no-show"
            ? "Cliente marcado como não compareceu."
            : "Cliente passou a vez."
      );
      await loadWaitlist();
    } catch (err) {
      if (action === "no-show") setNoShowModal(null);
      setError(err instanceof Error ? err.message : "Não foi possível atualizar a entrada.");
    } finally {
      if (action === "no-show") noShowSubmittingRef.current = false;
      setCalling(false);
    }
  }

  const entries = useMemo(() => data?.session?.entries ?? [], [data?.session?.entries]);
  const nextWaitingClient = useMemo(
    () => entries.find((entry) => entry.status === "WAITING"),
    [entries]
  );
  const calledClient = useMemo(
    () => entries.find((entry) => entry.status === "CALLED" && entry.calledByMemberId === data?.currentMemberId),
    [data?.currentMemberId, entries]
  );
  const waitingCount = useMemo(
    () => entries.filter((e) => e.status === "WAITING").length,
    [entries]
  );
  const isOpen = data?.session?.status === "OPEN";

  if (loading) {
    return (
      <>
        <Header
          title="Fila Online"
          subtitle="Chame o próximo cliente e confirme a presença antes de iniciar o atendimento."
          showMenuButton={false}
        />
        <PageShell>
          <div className="mx-auto max-w-4xl space-y-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <Skeleton className="h-28 w-full rounded-[var(--radius-lg)]" />
              <Skeleton className="h-28 w-full rounded-[var(--radius-lg)]" />
            </div>
            <Skeleton className="h-52 w-full rounded-[var(--radius-lg)]" />
          </div>
        </PageShell>
      </>
    );
  }

  return (
    <>
      <Header
        title="Fila Online"
        subtitle="Chame o próximo cliente e confirme a presença antes de iniciar o atendimento."
        showMenuButton={false}
        actions={
          data ? (
            <Badge variant={isOpen ? "success" : "warning"}>
              <span
                className={`h-2 w-2 rounded-full ${
                  isOpen ? "bg-success" : "bg-warning"
                }`}
              />
              {isOpen ? "Fila Aberta" : "Fila Fechada / Pausada"}
            </Badge>
          ) : null
        }
      />

      <PageShell>
        <div className="mx-auto max-w-4xl space-y-6">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-brand">
            Área do Profissional
          </p>
          {error ? (
            <div
              role="alert"
              className="rounded-[var(--radius-lg)] border border-danger/30 bg-danger-subtle p-4 text-sm text-danger"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <span>{error}</span>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => void loadWaitlist()}
                >
                  Tentar novamente
                </Button>
              </div>
            </div>
          ) : null}

          {success ? (
            <div
              role="status"
              className="rounded-[var(--radius-lg)] border border-success/30 bg-success-subtle p-4 text-sm font-medium text-success"
            >
              {success}
            </div>
          ) : null}

          {data ? (
            <>
              <section className="grid gap-4 sm:grid-cols-2">
                <Card className="p-5">
                  <p className="text-xs font-medium uppercase tracking-wider text-text-muted">
                    Status da fila
                  </p>
                  <div className="mt-2 flex items-center gap-3">
                    <span
                      className={`h-3 w-3 rounded-full ${
                        isOpen ? "bg-success" : "bg-warning"
                      }`}
                    />
                    <h2 className="font-serif text-xl font-semibold text-text-primary">
                      {isOpen ? "Fila Aberta" : "Fila Fechada / Pausada"}
                    </h2>
                  </div>
                </Card>

                <Card className="p-5">
                  <p className="text-xs font-medium uppercase tracking-wider text-text-muted">
                    Clientes aguardando
                  </p>
                  <p className="mt-2 font-serif text-3xl font-semibold text-text-primary">
                    {waitingCount}
                  </p>
                </Card>
              </section>

              <Card className="p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-serif text-lg font-semibold text-text-primary">
                Próximo cliente
              </h2>
              {isOpen && (calledClient || nextWaitingClient) ? (
                <Badge variant={calledClient ? "brand" : "neutral"}>
                  {calledClient ? "Chamado" : "Na fila"}
                </Badge>
              ) : null}
            </div>

            {!isOpen ? (
              <div className="mt-4">
                <EmptyState
                  title="Fila fechada ou pausada"
                  description="A fila online não está aberta no momento."
                />
              </div>
            ) : calledClient ? (
              <div className="mt-4 space-y-4">
                <div className="rounded-[var(--radius-md)] border border-brand/30 bg-brand-subtle p-4">
                  <span className="text-xs font-semibold uppercase tracking-wider text-brand">
                    Cliente chamado
                  </span>
                  <h3 className="mt-1 font-serif text-xl font-semibold text-text-primary">
                    {calledClient.customerName}
                  </h3>
                  <p className="mt-0.5 text-sm text-text-secondary">
                    {calledClient.maskedPhone}
                  </p>
                </div>
                <div className="flex flex-wrap gap-3">
                  <Button
                    type="button"
                    variant="success"
                    size="lg"
                    onClick={() => void handleEntryAction(calledClient.id, "start-service")}
                    disabled={calling}
                    isLoading={calling}
                  >
                    {calling ? "Iniciando..." : "Iniciar atendimento"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={() => void handleEntryAction(calledClient.id, "pass-turn")}
                    disabled={calling}
                  >
                    Passar vez
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="lg"
                    onClick={() =>
                      setNoShowModal({
                        entryId: calledClient.id,
                        customerName: calledClient.customerName,
                      })
                    }
                    disabled={calling}
                  >
                    Não apareceu
                  </Button>
                </div>
              </div>
            ) : !nextWaitingClient ? (
              <div className="mt-4">
                <EmptyState
                  title="Fila vazia"
                  description="Nenhum cliente aguardando na fila."
                />
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="rounded-[var(--radius-md)] border border-border bg-surface-raised p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <span className="text-xs font-medium uppercase tracking-wider text-text-muted">
                        Senha #{nextWaitingClient.queueNumber}
                      </span>
                      <h3 className="mt-1 font-serif text-xl font-semibold text-text-primary">
                        {nextWaitingClient.customerName}
                      </h3>
                      <p className="mt-0.5 text-sm text-text-secondary">
                        {nextWaitingClient.maskedPhone}
                      </p>
                    </div>
                    <div className="text-left sm:text-right">
                      <p className="text-xs font-medium uppercase tracking-wider text-text-muted">
                        Serviço
                      </p>
                      <p className="mt-0.5 text-sm font-medium text-text-primary">
                        {nextWaitingClient.serviceName ?? "Não especificado"}
                      </p>
                      {nextWaitingClient.preferredMemberName ? (
                        <p className="mt-1 text-xs font-medium text-brand">
                          Preferência: {nextWaitingClient.preferredMemberName}
                        </p>
                      ) : (
                        <p className="mt-1 text-xs text-text-muted">
                          Sem preferência
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="primary"
                  size="lg"
                  onClick={() => void handleCallNext(false)}
                  disabled={calling}
                  isLoading={calling}
                  className="w-full sm:w-auto"
                >
                  {calling ? "Chamando..." : "Chamar próximo para mim"}
                </Button>
              </div>
            )}
              </Card>
            </>
          ) : null}
        </div>
      </PageShell>

      {mismatchModal ? (
        <Dialog
          isOpen
          onClose={() => setMismatchModal(null)}
          title="Preferência divergente"
          footer={
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setMismatchModal(null)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="primary"
                onClick={() => void handleCallNext(true)}
              >
                Confirmar e chamar
              </Button>
            </>
          }
        >
          <p className="text-sm text-text-secondary">
            Este cliente indicou preferência por{" "}
            <strong className="text-text-primary">
              {mismatchModal.preferredMemberName}
            </strong>
            . Deseja chamar para o seu atendimento mesmo assim?
          </p>
        </Dialog>
      ) : null}

      {noShowModal ? (
        <ConfirmDialog
          isOpen
          onClose={() => {
            if (!calling) setNoShowModal(null);
          }}
          onConfirm={() => {
            void handleEntryAction(noShowModal.entryId, "no-show");
          }}
          title="Cliente não apareceu?"
          description={`Este cliente será removido da fila e marcado como não compareceu. (${noShowModal.customerName})`}
          confirmLabel={calling ? "Confirmando..." : "Confirmar não comparecimento"}
          cancelLabel="Cancelar"
          isLoading={calling}
          variant="danger"
        />
      ) : null}
    </>
  );
}
