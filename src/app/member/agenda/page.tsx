"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  todayIsoBR,
  formatHeaderDate,
  formatAppointmentDateTimeForMessage,
} from "@/lib/time-utils";
import {
  formatWhatsAppPhone,
  generateWhatsAppMessage,
  generateWhatsAppLink,
} from "@/lib/whatsapp";
import { extractServiceQuantities } from "@/lib/appointments/notes-metadata";
import {
  Appointment,
  AppointmentModal,
  CalendarGrid,
  CancelModal,
  getTodayStr,
  getWeekDays,
  Member,
  NewAppointmentInitialState,
  ScheduleBlock,
  ScheduleBlockDetailsModal,
  Service,
} from "@/components/agenda";
import { PageShell } from "@/components/ui/AppShell";
import { Header } from "@/components/ui/Header";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { Divider } from "@/components/ui/Divider";
import { CheckoutModal } from "./checkout-modal";

function formatTime(isoString: string) {
  const d = new Date(isoString);
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

function formatDateDisplay(dateStr: string) {
  const todayStr = todayIsoBR();
  const [ty, tm, td] = todayStr.split("-").map(Number);
  const todayObj = new Date(Date.UTC(ty, tm - 1, td));

  const tomorrowObj = new Date(todayObj);
  tomorrowObj.setUTCDate(todayObj.getUTCDate() + 1);
  const tomorrowStr = `${tomorrowObj.getUTCFullYear()}-${String(tomorrowObj.getUTCMonth() + 1).padStart(2, "0")}-${String(tomorrowObj.getUTCDate()).padStart(2, "0")}`;

  const yesterdayObj = new Date(todayObj);
  yesterdayObj.setUTCDate(todayObj.getUTCDate() - 1);
  const yesterdayStr = `${yesterdayObj.getUTCFullYear()}-${String(yesterdayObj.getUTCMonth() + 1).padStart(2, "0")}-${String(yesterdayObj.getUTCDate()).padStart(2, "0")}`;

  const header = formatHeaderDate(dateStr);
  const [weekday, ...rest] = header.split(", ");
  const formatted = rest.join(", ");

  if (dateStr === todayStr) return { label: "Hoje", sub: formatted };
  if (dateStr === tomorrowStr) return { label: "Amanhã", sub: formatted };
  if (dateStr === yesterdayStr) return { label: "Ontem", sub: formatted };
  return { label: weekday.charAt(0).toUpperCase() + weekday.slice(1), sub: formatted };
}

function shiftDate(dateStr: string, days: number) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function formatBlockPeriod(block: ScheduleBlock) {
  if (block.allDay) return "Dia inteiro";
  return `${formatTime(block.startDate)} - ${formatTime(block.endDate)}`;
}

// ─── Appointment Card (List View) ──────────────────────────────────────────

function AppointmentCard({
  appointment,
  onStatusChange,
  onCheckoutSuccess,
  onFeedback,
}: {
  appointment: Appointment;
  onStatusChange: (id: string, status: string) => void;
  onCheckoutSuccess: () => Promise<void>;
  onFeedback: (msg: { type: "success" | "error"; text: string }) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const changeStatus = async (status: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/member/agenda/${appointment.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        const updated = await res.json();
        onStatusChange(appointment.id, updated.status);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleFinalize = async (mode: "pay_now" | "leave_for_cash", method?: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/member/agenda/${appointment.id}/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          method,
          idempotencyKey: `${appointment.id}-${Date.now()}`,
        }),
      });
      if (res.ok) {
        const result = await res.json();
        await onCheckoutSuccess();
        const message =
          result.message ||
          (mode === "pay_now"
            ? "Atendimento finalizado e pagamento registrado."
            : "Atendimento concluído. Pagamento pendente no caixa.");
        onFeedback({ type: "success", text: message });
      } else {
        const error = await res.json().catch(() => ({}));
        throw new Error(error.message || error.error || "Falha no checkout.");
      }
    } finally {
      setLoading(false);
    }
  };

  const quantitiesMap = extractServiceQuantities(appointment.notes);
  const serviceNames = (appointment.services || [])
    .map((s) => {
      const qty = quantitiesMap[s.serviceId ?? s.service?.id] ?? 1;
      return qty > 1 ? `${s.service?.name} x${qty}` : s.service?.name;
    })
    .join(", ");
  const endTime = (() => {
    const start = new Date(appointment.dateTime);
    start.setUTCMinutes(start.getUTCMinutes() + appointment.durationMin);
    return start.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  })();
  const price = parseFloat(appointment.totalPrice || "0").toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });

  const isTerminal = ["COMPLETED", "CANCELLED", "NO_SHOW"].includes(appointment.status);

  // Lógica de Lembrete WhatsApp
  const formattedPhone = formatWhatsAppPhone(appointment.customer?.phone);
  const { date: waDate, time: waTime } = formatAppointmentDateTimeForMessage(appointment.dateTime);
  const message = generateWhatsAppMessage(
    appointment.customer?.name || "Cliente",
    appointment.barbershop?.name || "Barbearia",
    waDate,
    waTime,
    serviceNames
  );
  const waLink = formattedPhone ? generateWhatsAppLink(appointment.customer?.phone, message) : null;

  return (
    <Card className={`p-4 space-y-3 transition-opacity ${isTerminal ? "opacity-65" : ""}`}>
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="shrink-0 text-center bg-surface-raised border border-border-subtle rounded-lg px-3 py-1.5 min-w-[64px]">
            <p className="text-sm font-bold text-text-primary tabular-nums">{formatTime(appointment.dateTime)}</p>
            <p className="text-[10px] text-text-muted tabular-nums">{endTime}</p>
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-text-primary truncate">{appointment.customer?.name}</p>
            <p className="text-xs text-text-secondary truncate">{appointment.customer?.phone}</p>
          </div>
        </div>
        <StatusBadge status={appointment.status} className="shrink-0" />
      </div>

      {/* Services */}
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-text-secondary truncate">{serviceNames}</p>
        <p className="shrink-0 text-sm font-semibold text-brand">{price}</p>
      </div>

      {/* Duration */}
      <p className="text-xs text-text-muted">{appointment.durationMin} min</p>

      {/* Notes */}
      {appointment.notes && (
        <p className="text-xs text-text-secondary italic border-l-2 border-border-strong pl-2.5">
          {appointment.notes}
        </p>
      )}

      {/* WhatsApp Reminder Section */}
      {!isTerminal && (
        <div className="pt-2 border-t border-border-subtle space-y-2">
          {!formattedPhone ? (
            <p className="text-xs text-text-muted italic">Cliente sem telefone cadastrado</p>
          ) : (
            <a
              href={waLink || "#"}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[40px] text-center text-xs font-semibold px-3 py-2 rounded-lg flex items-center justify-center gap-1.5 transition-colors bg-surface-raised text-text-primary hover:bg-surface-hover border border-border-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="shrink-0 text-success">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L0 24l6.335-1.662c1.746.953 3.71 1.458 5.706 1.459h.008c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
              </svg>
              Enviar Lembrete por WhatsApp
            </a>
          )}
        </div>
      )}

      {/* Actions */}
      {!isTerminal && (
        <div className="flex flex-wrap gap-2 pt-2 border-t border-border-subtle">
          {appointment.status === "PENDING" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => changeStatus("CONFIRMED")}
              disabled={loading}
              className="text-xs border-info/30 text-info hover:bg-info-subtle"
            >
              Confirmar
            </Button>
          )}
          {appointment.status === "CONFIRMED" && (
            <>
              {appointment.operationalState === "AWAITING_PAYMENT" ? (
                <Badge variant="warning">Aguardando pagamento</Badge>
              ) : (
                <Button
                  type="button"
                  variant="success"
                  size="sm"
                  onClick={() => setCheckoutOpen(true)}
                  disabled={loading}
                  className="text-xs"
                >
                  Finalizar atendimento
                </Button>
              )}
            </>
          )}
          {["PENDING", "CONFIRMED"].includes(appointment.status) && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => changeStatus("NO_SHOW")}
                disabled={loading}
                className="text-xs border-danger/30 text-danger hover:bg-danger-subtle"
              >
                Não compareceu
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => changeStatus("CANCELLED")}
                disabled={loading}
                className="text-xs"
              >
                Cancelar
              </Button>
            </>
          )}
        </div>
      )}

      {checkoutOpen && (
        <CheckoutModal
          appointment={appointment}
          isOpen={checkoutOpen}
          onClose={() => setCheckoutOpen(false)}
          onFinalize={handleFinalize}
        />
      )}
    </Card>
  );
}

// ─── Agenda Content ─────────────────────────────────────────────────────────

function AgendaContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const dateParam = searchParams.get("date");
  const today = getTodayStr();
  const currentDate = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : today;

  const [viewMode, setViewMode] = useState<"grid" | "list">("list");
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [scheduleBlocks, setScheduleBlocks] = useState<ScheduleBlock[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [barbershopName, setBarbershopName] = useState("Tem Barber");
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Modals state
  const [editTarget, setEditTarget] = useState<Appointment | null | "new">(null);
  const [newAppointmentInitial, setNewAppointmentInitial] =
    useState<NewAppointmentInitialState | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Appointment | null>(null);
  const [checkoutTarget, setCheckoutTarget] = useState<Appointment | null>(null);
  const [selectedScheduleBlock, setSelectedScheduleBlock] = useState<{
    block: ScheduleBlock;
    memberName: string;
  } | null>(null);

  // Form de bloqueio rápido da própria agenda
  const [blockAllDay, setBlockAllDay] = useState(false);
  const [blockStartTime, setBlockStartTime] = useState("10:00");
  const [blockEndTime, setBlockEndTime] = useState("11:00");
  const [blockReason, setBlockReason] = useState("");
  const [blockError, setBlockError] = useState<string | null>(null);
  const [savingBlock, setSavingBlock] = useState(false);
  const [deletingBlockId, setDeletingBlockId] = useState<string | null>(null);

  const fetchAppointments = useCallback(async (date: string) => {
    setLoading(true);
    try {
      const [agendaRes, blocksRes, servicesRes] = await Promise.all([
        fetch(`/api/member/agenda?date=${date}`),
        fetch(`/api/member/schedule-blocks?date=${date}`),
        fetch("/api/member/services"),
      ]);

      if (agendaRes.ok) {
        const data = await agendaRes.json();
        if (Array.isArray(data)) {
          setAppointments(data);
        } else {
          setAppointments(data.appointments ?? []);
          if (data.barbershopName) setBarbershopName(data.barbershopName);
          if (data.services?.length) setServices(data.services);
        }
      }

      if (blocksRes.ok) {
        const blocksData = await blocksRes.json();
        setScheduleBlocks(Array.isArray(blocksData) ? blocksData : []);
      }

      if (servicesRes.ok) {
        const svcData = await servicesRes.json();
        setServices(Array.isArray(svcData) ? svcData : (svcData.services ?? []));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) {
        fetchAppointments(currentDate);
      }
    });
    return () => {
      active = false;
    };
  }, [currentDate, fetchAppointments]);

  const navigate = (days: number) => {
    const newDate = shiftDate(currentDate, days);
    router.push(`/member/agenda?date=${newDate}`);
  };

  const createScheduleBlock = async (event: FormEvent) => {
    event.preventDefault();
    setBlockError(null);

    const reason = blockReason.trim();
    if (reason.length < 3) {
      setBlockError("Informe um motivo com pelo menos 3 caracteres.");
      return;
    }
    if (!blockAllDay && blockEndTime <= blockStartTime) {
      setBlockError("Horário final deve ser maior que o inicial.");
      return;
    }

    setSavingBlock(true);
    try {
      const body = blockAllDay
        ? { startDate: currentDate, reason, allDay: true, memberId: "ignored-by-server" }
        : {
            startDate: `${currentDate}T${blockStartTime}:00.000Z`,
            endDate: `${currentDate}T${blockEndTime}:00.000Z`,
            reason,
            allDay: false,
            memberId: "ignored-by-server",
          };
      const res = await fetch("/api/member/schedule-blocks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setBlockError(data.message ?? data.error ?? "Erro ao bloquear agenda.");
        return;
      }
      setBlockReason("");
      await fetchAppointments(currentDate);
    } finally {
      setSavingBlock(false);
    }
  };

  const deleteScheduleBlock = async (id: string) => {
    setDeletingBlockId(id);
    setBlockError(null);
    try {
      const res = await fetch(`/api/member/schedule-blocks/${id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        setBlockError(data.message ?? data.error ?? "Erro ao excluir bloqueio.");
        return;
      }
      setScheduleBlocks((prev) => prev.filter((block) => block.id !== id));
    } finally {
      setDeletingBlockId(null);
    }
  };

  const handleStatusChange = (id: string, newStatus: string) => {
    setAppointments((prev) =>
      prev.map((a) => (a.id === id ? { ...a, status: newStatus as Appointment["status"] } : a))
    );
  };

  const handleOpenComanda = (appointment: Appointment) => {
    setCheckoutTarget(appointment);
  };

  const openNewAppointment = (initialState: NewAppointmentInitialState | null = null) => {
    setNewAppointmentInitial(initialState);
    setEditTarget("new");
  };

  const handleSavedAppointment = (saved: Appointment) => {
    setAppointments((prev) => {
      const idx = prev.findIndex((a) => a.id === saved.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = saved;
        return next;
      }
      return [...prev, saved];
    });
    setEditTarget(null);
    setNewAppointmentInitial(null);
  };

  // Derive member identity for scoped single-column view
  const currentMemberId =
    appointments[0]?.barber?.id ||
    scheduleBlocks[0]?.memberId ||
    (session as { memberId?: string } | null)?.memberId ||
    (session?.user as { id?: string } | null)?.id ||
    "current-member";

  const currentMemberName =
    appointments[0]?.barber?.user?.name ||
    session?.user?.name ||
    "Meu Perfil";

  const memberObj: Member = {
    id: currentMemberId,
    user: { name: currentMemberName },
    startTime: "08:00",
    endTime: "21:00",
  };

  // Metrics are strictly the member's own numbers (never global shop metrics)
  const confirmed = appointments.filter((a) => a.status === "CONFIRMED").length;
  const pending = appointments.filter((a) => a.status === "PENDING").length;
  const completed = appointments.filter((a) => a.status === "COMPLETED").length;
  const revenue = appointments.reduce((sum, a) => {
    if (a.status === "CANCELLED") return sum;
    return sum + (a.productionValue ?? parseFloat(a.totalPrice || "0"));
  }, 0);

  const dateDisplay = formatDateDisplay(currentDate);

  return (
    <>
      <Header
        title="Minha Agenda"
        subtitle={`${dateDisplay.label} — ${dateDisplay.sub}`}
        showMenuButton={false}
        actions={
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => openNewAppointment()}
            className="font-semibold"
          >
            + Novo Agendamento
          </Button>
        }
      />

      <PageShell className="space-y-6">
        {/* Modals */}
        {editTarget !== null && (
          <AppointmentModal
            appointment={editTarget === "new" ? null : editTarget}
            members={[memberObj]}
            barbershopServices={services}
            appointments={appointments}
            currentDate={currentDate}
            initialState={editTarget === "new" ? newAppointmentInitial : null}
            initialBookingMode="NORMAL"
            mode="member"
            scopedMemberId={currentMemberId}
            onClose={() => {
              setEditTarget(null);
              setNewAppointmentInitial(null);
            }}
            onSaved={handleSavedAppointment}
          />
        )}

        {cancelTarget && (
          <CancelModal
            appointment={cancelTarget}
            mode="member"
            onClose={() => setCancelTarget(null)}
            onCancelled={(a) => {
              handleStatusChange(a.id, "CANCELLED");
              setCancelTarget(null);
            }}
          />
        )}

        {selectedScheduleBlock && (
          <ScheduleBlockDetailsModal
            block={selectedScheduleBlock.block}
            memberName={selectedScheduleBlock.memberName}
            mode="member"
            onClose={() => setSelectedScheduleBlock(null)}
            onDeleted={(id) => {
              setScheduleBlocks((prev) => prev.filter((b) => b.id !== id));
              setSelectedScheduleBlock(null);
            }}
          />
        )}

        {checkoutTarget && (
          <CheckoutModal
            appointment={checkoutTarget}
            isOpen={!!checkoutTarget}
            onClose={() => setCheckoutTarget(null)}
            onFinalize={async (mode, method) => {
              const res = await fetch(`/api/member/agenda/${checkoutTarget.id}/checkout`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  mode,
                  method,
                  idempotencyKey: `${checkoutTarget.id}-${Date.now()}`,
                }),
              });
              if (res.ok) {
                await fetchAppointments(currentDate);
                setCheckoutTarget(null);
                setFeedback({
                  type: "success",
                  text:
                    mode === "pay_now"
                      ? "Atendimento finalizado e pagamento registrado."
                      : "Atendimento concluído. Pagamento pendente no caixa.",
                });
              } else {
                const err = await res.json().catch(() => ({}));
                throw new Error(err.message || err.error || "Erro ao finalizar atendimento.");
              }
            }}
          />
        )}

        {feedback && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
              feedback.type === "success"
                ? "border-success/30 bg-success-subtle text-success"
                : "border-danger/30 bg-danger-subtle text-danger"
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="underline font-semibold shrink-0 cursor-pointer"
            >
              Fechar
            </button>
          </div>
        )}

        {/* Day navigation & view switcher */}
        <Card className="p-4">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2 sm:gap-3">
              <IconButton
                variant="outline"
                onClick={() => navigate(-1)}
                aria-label="Dia anterior"
                title="Dia anterior"
                icon={
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                }
              />
              <div className="text-center md:text-left min-w-[140px]">
                <p className="heading-3 text-text-primary">{dateDisplay.label}</p>
                <p className="body-small text-text-secondary">{dateDisplay.sub}</p>
              </div>
              <IconButton
                variant="outline"
                onClick={() => navigate(1)}
                aria-label="Próximo dia"
                title="Próximo dia"
                icon={
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="9 18 15 12 9 6" />
                  </svg>
                }
              />
              {currentDate !== today && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => router.push("/member/agenda")}
                  className="text-xs border-brand/30 text-brand hover:bg-brand-subtle"
                >
                  Hoje
                </Button>
              )}
            </div>

            <div className="flex rounded-lg border border-border-subtle bg-background p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                className={`px-3.5 py-2 min-h-[36px] rounded-md transition-colors cursor-pointer ${
                  viewMode === "grid"
                    ? "bg-brand-subtle text-brand border border-brand/30"
                    : "text-text-secondary hover:text-text-primary"
                }`}
              >
                Grade
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`px-3.5 py-2 min-h-[36px] rounded-md transition-colors cursor-pointer ${
                  viewMode === "list"
                    ? "bg-brand-subtle text-brand border border-brand/30"
                    : "text-text-secondary hover:text-text-primary"
                }`}
              >
                Lista
              </button>
            </div>
          </div>
        </Card>

        {/* Week days navigation strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none text-xs">
          {getWeekDays(currentDate).map((day) => {
            const isSelected = day.iso === currentDate;
            const isDayToday = day.iso === today;
            return (
              <button
                key={day.iso}
                type="button"
                onClick={() => router.push(`/member/agenda?date=${day.iso}`)}
                className={`flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border text-xs font-semibold shrink-0 transition-all cursor-pointer ${
                  isSelected
                    ? "bg-brand-subtle border-brand/50 text-brand shadow-sm"
                    : "bg-surface border-border-subtle text-text-secondary hover:text-text-primary hover:bg-surface-hover"
                }`}
                title={`${day.weekday}, ${day.dayNum}`}
              >
                <span>{day.label}</span>
                {isDayToday && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${isSelected ? "bg-brand" : "bg-brand/70"}`}
                    title="Hoje"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Member's Own Daily Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: "Total", value: appointments.length, color: "text-text-primary" },
            { label: "Confirmados", value: confirmed, color: "text-info" },
            { label: "Pendentes", value: pending, color: "text-warning" },
            {
              label: "Produção",
              value: revenue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
              color: "text-success",
            },
          ].map((stat) => (
            <Card key={stat.label} className="p-3.5 text-center">
              <p className={`text-lg font-bold ${stat.color}`}>{stat.value}</p>
              <p className="text-[11px] uppercase tracking-wider text-text-muted mt-0.5">{stat.label}</p>
            </Card>
          ))}
        </div>

        {/* Bloquear própria agenda (form & active blocks) */}
        <Card className="p-4 space-y-4">
          <form onSubmit={createScheduleBlock} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-text-primary">Bloquear própria agenda</h2>
              <label className="flex items-center gap-2 text-xs font-semibold text-text-secondary cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={blockAllDay}
                  onChange={(e) => setBlockAllDay(e.target.checked)}
                  className="accent-brand"
                />
                Dia inteiro
              </label>
            </div>
            {!blockAllDay && (
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="time"
                  value={blockStartTime}
                  onChange={(e) => setBlockStartTime(e.target.value)}
                  title="Início do bloqueio"
                  className="w-full min-w-0 min-h-[44px] rounded-lg border border-border-strong bg-surface-raised px-3 py-2 text-sm text-text-primary [color-scheme:dark] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                />
                <input
                  type="time"
                  value={blockEndTime}
                  onChange={(e) => setBlockEndTime(e.target.value)}
                  title="Fim do bloqueio"
                  className="w-full min-w-0 min-h-[44px] rounded-lg border border-border-strong bg-surface-raised px-3 py-2 text-sm text-text-primary [color-scheme:dark] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                />
              </div>
            )}
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                value={blockReason}
                onChange={(e) => setBlockReason(e.target.value)}
                placeholder="Motivo do bloqueio"
                className="min-w-0 flex-1 min-h-[44px] rounded-lg border border-border-strong bg-surface-raised px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              />
              <Button
                type="submit"
                variant="primary"
                size="sm"
                isLoading={savingBlock}
                disabled={savingBlock}
                className="min-h-[44px] px-5 font-semibold shrink-0"
              >
                Bloquear
              </Button>
            </div>
            {blockError && (
              <p role="alert" className="text-xs font-semibold text-danger">
                {blockError}
              </p>
            )}
          </form>

          {scheduleBlocks.length > 0 && (
            <>
              <Divider />
              <div className="space-y-2">
                {scheduleBlocks.map((block) => (
                  <div
                    key={block.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface-raised px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-brand">{formatBlockPeriod(block)}</p>
                      <p className="truncate text-xs text-text-secondary">
                        {block.reason || "Bloqueio de agenda"}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => deleteScheduleBlock(block.id)}
                      disabled={deletingBlockId === block.id}
                      className="shrink-0 text-xs"
                    >
                      Excluir
                    </Button>
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>

        {/* Main Agenda View: Grid or List */}
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-32 w-full rounded-xl" />
            ))}
          </div>
        ) : viewMode === "grid" ? (
          <Card className="h-[700px] flex flex-col bg-background">
            <CalendarGrid
              appointments={appointments}
              scheduleBlocks={scheduleBlocks}
              members={[memberObj]}
              filterMember={currentMemberId}
              onEdit={(a) => setEditTarget(a)}
              onCancel={(a) => setCancelTarget(a)}
              onSelectScheduleBlock={(b, memberName) =>
                setSelectedScheduleBlock({ block: b, memberName })
              }
              onStatusChange={handleStatusChange}
              onAppointmentUpdated={(a) => {
                setAppointments((prev) => prev.map((x) => (x.id === a.id ? a : x)));
              }}
              onOpenComanda={handleOpenComanda}
              currentDate={currentDate}
              onEmptySlotClick={openNewAppointment}
              barbershopName={barbershopName}
              mode="member"
            />
          </Card>
        ) : appointments.length === 0 ? (
          <EmptyState
            title="Nenhum agendamento para este dia"
            description="Aproveite para descansar ou cadastre um novo agendamento."
            icon={
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="18" rx="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
              </svg>
            }
            action={
              <Button type="button" variant="primary" size="sm" onClick={() => openNewAppointment()}>
                + Novo Agendamento
              </Button>
            }
          />
        ) : (
          <div className="space-y-3">
            {/* Active appointments */}
            {appointments
              .filter((a) => !["COMPLETED", "CANCELLED", "NO_SHOW"].includes(a.status))
              .map((a) => (
                <AppointmentCard
                  key={a.id}
                  appointment={a}
                  onStatusChange={handleStatusChange}
                  onCheckoutSuccess={() => fetchAppointments(currentDate)}
                  onFeedback={setFeedback}
                />
              ))}
            {/* Completed / terminal */}
            {appointments.filter((a) => ["COMPLETED", "CANCELLED", "NO_SHOW"].includes(a.status))
              .length > 0 && (
              <div className="pt-2">
                <p className="label text-text-muted mb-2">
                  Finalizados ({completed})
                </p>
                <div className="space-y-3">
                  {appointments
                    .filter((a) => ["COMPLETED", "CANCELLED", "NO_SHOW"].includes(a.status))
                    .map((a) => (
                      <AppointmentCard
                        key={a.id}
                        appointment={a}
                        onStatusChange={handleStatusChange}
                        onCheckoutSuccess={() => fetchAppointments(currentDate)}
                        onFeedback={setFeedback}
                      />
                    ))}
                </div>
              </div>
            )}
          </div>
        )}
      </PageShell>
    </>
  );
}

// ─── Page export ────────────────────────────────────────────────────────────

export default function AgendaPage() {
  return (
    <Suspense
      fallback={
        <PageShell className="space-y-6">
          <Skeleton className="h-16 w-full rounded-xl" />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-20 w-full rounded-xl" />
            ))}
          </div>
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-32 w-full rounded-xl" />
            ))}
          </div>
        </PageShell>
      }
    >
      <AgendaContent />
    </Suspense>
  );
}
