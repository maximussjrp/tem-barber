import crypto from "node:crypto";
import prisma from "@/lib/prisma";
import {
  extractAsaasEventId,
  parseBarbershopIdFromExternalReference,
  sanitizeAsaasPayloadForLog,
} from "@/lib/asaas/mappers";
import {
  AsaasWebhookPayload,
  processAsaasWebhookPayload,
  ProcessWebhookResult,
} from "@/lib/asaas/webhooks";

export type SharedRouterTargetSystem = "TEM_BARBER" | "RITMOELA" | "UNKNOWN" | "CONFLICT";

export interface SharedRouterResult extends ProcessWebhookResult {
  persisted: boolean;
  routedTo: SharedRouterTargetSystem;
  outboxId?: string;
  outboxStatus?: string;
  reason?: string;
}

export function getAsaasSourceAccount(): string {
  return process.env.ASAAS_SOURCE_ACCOUNT_ID?.trim() || "asaas_prod_primary";
}

export function getAsaasSourceEnvironment(): string {
  return (process.env.ASAAS_ENV || "production").trim().toLowerCase();
}

export function isRitmoElaExternalReference(extRef?: string | null): boolean {
  if (!extRef || typeof extRef !== "string") return false;
  const t = extRef.trim();
  return t.startsWith("re_barbershop_") || t.startsWith("re_sub_") || t.startsWith("ritmoela:op:");
}

export function isTemBarberExplicitExternalReference(extRef?: string | null): boolean {
  if (!extRef || typeof extRef !== "string") return false;
  const t = extRef.trim();
  return t.startsWith("tb_barbershop_") || t.startsWith("tb_sub_");
}

function isValidEventId(eventId: string | null | undefined): eventId is string {
  if (!eventId || typeof eventId !== "string") return false;
  const t = eventId.trim();
  return t.length >= 3 && t.length <= 160 && !/\s/.test(t);
}

/**
 * Impressao digital canonica dos campos financeiros do evento Asaas.
 * Permite detectar colisao do mesmo asaasEventId com conteudo financeiro conflitante.
 */
export function computeAsaasFinancialFingerprint(payload: AsaasWebhookPayload | null | undefined): string {
  const safe: AsaasWebhookPayload = payload && typeof payload === "object" ? payload : {};
  const canonical = {
    event: safe.event ?? null,
    payment: safe.payment
      ? {
          id: safe.payment.id ?? null,
          customer: safe.payment.customer ?? null,
          subscription: safe.payment.subscription ?? null,
          status: safe.payment.status ?? null,
          value: safe.payment.value ?? null,
          dueDate: safe.payment.dueDate ?? null,
          externalReference: safe.payment.externalReference ?? null,
        }
      : null,
    subscription: safe.subscription
      ? {
          id: safe.subscription.id ?? null,
          customer: safe.subscription.customer ?? null,
          status: safe.subscription.status ?? null,
          value: safe.subscription.value ?? null,
          cycle: safe.subscription.cycle ?? null,
          nextDueDate: safe.subscription.nextDueDate ?? null,
          externalReference: safe.subscription.externalReference ?? null,
        }
      : null,
    externalReference: typeof safe.externalReference === "string" ? safe.externalReference : null,
  };
  return crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function extractAllExternalReferences(payload: AsaasWebhookPayload): string[] {
  const raw = [
    payload.payment?.externalReference,
    payload.subscription?.externalReference,
    typeof payload.externalReference === "string" ? payload.externalReference : null,
  ];
  return Array.from(
    new Set(raw.filter((r): r is string => typeof r === "string" && r.trim().length > 0).map((r) => r.trim()))
  );
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002";
}

export interface ClassificationOutcome {
  decision: "PROCESS_TEM_BARBER" | "ENQUEUE_RITMOELA" | "QUARANTINE";
  targetSystem: SharedRouterTargetSystem;
  reason: string;
  eventId: string | null;
  primaryExternalRef: string | null;
}

/**
 * Classificador deterministico de titularidade no webhook compartilhado.
 * - Nao confia apenas no prefixo: consulta todos os identificadores financeiros no banco do Tem Barber.
 * - Falhas de banco propagam excecao (nunca interpretadas como ausencia de titularidade).
 */
export async function classifySharedAsaasWebhookEvent(
  payload: AsaasWebhookPayload
): Promise<ClassificationOutcome> {
  const eventId = extractAsaasEventId(payload);
  const allRefs = extractAllExternalReferences(payload);
  const primaryExternalRef = allRefs[0] ?? null;

  const hasRitmoElaRef = allRefs.some((r) => isRitmoElaExternalReference(r));
  const hasTemBarberRef = allRefs.some((r) => isTemBarberExplicitExternalReference(r));
  const isNonFinancialEvent = !payload.payment && !payload.subscription;

  // 0. Eventos nao-financeiros (ex: TEST_WEBHOOK) sem referencia RitmoEla seguem o fluxo original do Tem Barber
  if (isNonFinancialEvent && !hasRitmoElaRef) {
    return {
      decision: "PROCESS_TEM_BARBER",
      targetSystem: "TEM_BARBER",
      reason: "TEM_BARBER_NON_FINANCIAL_EVENT",
      eventId: isValidEventId(eventId) ? eventId : null,
      primaryExternalRef,
    };
  }

  // 1. Eventos financeiros sem ID valido vao para quarentena sem processamento financeiro automatico
  if (!isValidEventId(eventId)) {
    return {
      decision: "QUARANTINE",
      targetSystem: "UNKNOWN",
      reason: "MISSING_OR_INVALID_EVENT_ID",
      eventId: null,
      primaryExternalRef,
    };
  }

  // Conflito direto de referencias no mesmo payload
  if (hasRitmoElaRef && hasTemBarberRef) {
    return {
      decision: "QUARANTINE",
      targetSystem: "CONFLICT",
      reason: "CONFLICTING_SYSTEM_REFERENCES_IN_PAYLOAD",
      eventId,
      primaryExternalRef,
    };
  }

  // 2. Consultar titularidade no banco local do Tem Barber (excecoes propagam!)
  const payId = payload.payment?.id?.trim() || null;
  const subId = (payload.payment?.subscription || payload.subscription?.id)?.trim() || null;
  const custId = (payload.payment?.customer || payload.subscription?.customer)?.trim() || null;
  const tbShopIdFromRef = !hasRitmoElaRef
    ? parseBarbershopIdFromExternalReference(primaryExternalRef)
    : null;

  const [tbShopRow, tbSubRow, tbCustRow, tbPayRow] = await Promise.all([
    tbShopIdFromRef
      ? prisma.barbershop.findUnique({ where: { id: tbShopIdFromRef }, select: { id: true } })
      : Promise.resolve(null),
    subId
      ? prisma.asaasBillingSubscription.findUnique({
          where: { asaasSubscriptionId: subId },
          select: { barbershopId: true },
        })
      : Promise.resolve(null),
    custId
      ? prisma.asaasBillingCustomer.findUnique({
          where: { asaasCustomerId: custId },
          select: { barbershopId: true },
        })
      : Promise.resolve(null),
    payId
      ? prisma.asaasBillingPayment.findUnique({
          where: { asaasPaymentId: payId },
          select: { barbershopId: true },
        })
      : Promise.resolve(null),
  ]);

  const tbOwners = new Set<string>();
  if (tbShopRow?.id) tbOwners.add(tbShopRow.id);
  if (tbSubRow?.barbershopId) tbOwners.add(tbSubRow.barbershopId);
  if (tbCustRow?.barbershopId) tbOwners.add(tbCustRow.barbershopId);
  if (tbPayRow?.barbershopId) tbOwners.add(tbPayRow.barbershopId);

  // Conflito entre estabelecimentos dentro do proprio Tem Barber
  if (tbOwners.size > 1) {
    return {
      decision: "QUARANTINE",
      targetSystem: "CONFLICT",
      reason: "CONFLICTING_TEM_BARBER_TENANT_OWNERSHIP",
      eventId,
      primaryExternalRef,
    };
  }

  const ownedByTemBarber = tbOwners.size === 1;

  // Prefixo RitmoEla MAS identificador financeiro pertence ao Tem Barber -> CONFLITO
  if (hasRitmoElaRef && ownedByTemBarber) {
    return {
      decision: "QUARANTINE",
      targetSystem: "CONFLICT",
      reason: "RITMOELA_PREFIX_CONFLICTS_WITH_TEM_BARBER_OWNER",
      eventId,
      primaryExternalRef,
    };
  }

  // Prefixo RitmoEla sem conflito no Tem Barber -> Outbox duravel para RitmoEla
  if (hasRitmoElaRef) {
    return {
      decision: "ENQUEUE_RITMOELA",
      targetSystem: "RITMOELA",
      reason: "RITMOELA_NAMESPACE_MATCH",
      eventId,
      primaryExternalRef,
    };
  }

  // Pertencente ao Tem Barber (por prefixo tb_* ou por titularidade local comprovada)
  if (hasTemBarberRef || ownedByTemBarber) {
    return {
      decision: "PROCESS_TEM_BARBER",
      targetSystem: "TEM_BARBER",
      reason: ownedByTemBarber ? "TEM_BARBER_IDENTIFIER_OWNED" : "TEM_BARBER_NAMESPACE_MATCH",
      eventId,
      primaryExternalRef,
    };
  }

  // Evento sem externalReference (ou referencia desconhecida) nao encontrado no Tem Barber -> quarentena para resolucao assincrona (G3)
  return {
    decision: "QUARANTINE",
    targetSystem: "UNKNOWN",
    reason: primaryExternalRef ? "UNKNOWN_EXTERNAL_REFERENCE" : "UNRESOLVED_NO_EXTERNAL_REFERENCE",
    eventId,
    primaryExternalRef,
  };
}

/**
 * Ponto de entrada principal do roteador compartilhado no webhook do Tem Barber.
 * - Zero chamadas HTTP sincronas ao RitmoEla durante a recepcao.
 * - Deduplicacao cruzada entre asaas_webhook_events (Tem Barber) e asaas_webhook_forward_outbox.
 * - Persistencia duravel obrigatoria antes de retornar ok=true / persisted=true.
 */
export async function routeIncomingAsaasWebhook(rawPayload: unknown): Promise<SharedRouterResult> {
  if (!rawPayload || typeof rawPayload !== "object") {
    return { ok: false, persisted: false, routedTo: "UNKNOWN", error: "INVALID_PAYLOAD" };
  }

  const payload = rawPayload as AsaasWebhookPayload;
  const eventName = payload.event || "UNKNOWN_EVENT";
  const sourceAccount = getAsaasSourceAccount();
  const sourceEnvironment = getAsaasSourceEnvironment();
  const sanitizedPayload = sanitizeAsaasPayloadForLog(payload);
  const fingerprint = computeAsaasFinancialFingerprint(payload);

  const classification = await classifySharedAsaasWebhookEvent(payload);
  const { eventId, primaryExternalRef } = classification;

  // Checagem cruzada de duplicidade e conflito de payload entre asaas_webhook_events e asaas_webhook_forward_outbox
  if (eventId) {
    const existingOutbox = await prisma.asaasWebhookForwardOutbox.findFirst({
      where: { sourceAccount, sourceEnvironment, asaasEventId: eventId },
      select: { id: true, targetSystem: true, status: true, payloadFingerprint: true },
    });

    // 1. Mesmo eventId ja existe na outbox (RitmoEla/Quarentena)
    if (existingOutbox) {
      const payloadConflict = existingOutbox.payloadFingerprint !== fingerprint;
      const systemConflict =
        classification.decision === "PROCESS_TEM_BARBER" && existingOutbox.targetSystem !== "TEM_BARBER";

      if (payloadConflict || systemConflict) {
        await prisma.asaasWebhookForwardOutbox.update({
          where: { id: existingOutbox.id },
          data: {
            targetSystem: "CONFLICT",
            status: "NEEDS_RECONCILIATION",
            lastError: payloadConflict
              ? "CONFLICTING_PAYLOAD_FOR_EXISTING_EVENT_ID"
              : "CROSS_SYSTEM_EVENT_ID_DISPUTE",
          },
        });
        return {
          ok: true,
          persisted: true,
          routedTo: "CONFLICT",
          outboxId: existingOutbox.id,
          outboxStatus: "NEEDS_RECONCILIATION",
          eventId,
          reason: payloadConflict
            ? "CONFLICTING_PAYLOAD_FOR_EXISTING_EVENT_ID"
            : "CROSS_SYSTEM_EVENT_ID_DISPUTE",
        };
      }

      return {
        ok: true,
        persisted: true,
        duplicate: true,
        routedTo: existingOutbox.targetSystem as SharedRouterTargetSystem,
        outboxId: existingOutbox.id,
        outboxStatus: existingOutbox.status,
        eventId,
      };
    }

    // 2. Se nao for PROCESS_TEM_BARBER, verificar se o mesmo eventId ja foi consumido pelo Tem Barber
    if (classification.decision !== "PROCESS_TEM_BARBER") {
      const existingTbEvent = await prisma.asaasWebhookEvent.findFirst({
        where: { asaasEventId: eventId },
        orderBy: { createdAt: "desc" },
        select: { id: true, processingStatus: true, payload: true },
      });

      if (existingTbEvent) {
        const hasStoredPayload = existingTbEvent.payload !== null && existingTbEvent.payload !== undefined;
        const payloadConflict =
          hasStoredPayload &&
          computeAsaasFinancialFingerprint(existingTbEvent.payload as AsaasWebhookPayload) !== fingerprint;

        const quarantine = await prisma.asaasWebhookForwardOutbox.create({
          data: {
            sourceAccount,
            sourceEnvironment,
            asaasEventId: eventId,
            payloadFingerprint: fingerprint,
            targetSystem: "CONFLICT",
            event: eventName,
            externalReference: primaryExternalRef,
            payloadSanitized: sanitizedPayload as object,
            status: "NEEDS_RECONCILIATION",
            lastError: payloadConflict
              ? "CONFLICTING_PAYLOAD_WITH_TEM_BARBER_EVENT"
              : "CROSS_SYSTEM_EVENT_ID_DISPUTE",
          },
          select: { id: true, status: true },
        });
        return {
          ok: true,
          persisted: true,
          routedTo: "CONFLICT",
          outboxId: quarantine.id,
          outboxStatus: quarantine.status,
          eventId,
          reason: payloadConflict
            ? "CONFLICTING_PAYLOAD_WITH_TEM_BARBER_EVENT"
            : "CROSS_SYSTEM_EVENT_ID_DISPUTE",
        };
      }
    }
  }

  // Caminho 1: Evento exclusivo do Tem Barber -> fluxo original 100% preservado
  if (classification.decision === "PROCESS_TEM_BARBER") {
    const tbRes = await processAsaasWebhookPayload(payload);
    return {
      ...tbRes,
      persisted: true,
      routedTo: "TEM_BARBER",
      eventId: eventId ?? undefined,
    };
  }

  // Caminho 2 & 3: Evento RitmoEla (PENDING) ou Quarentena (NEEDS_RECONCILIATION) -> persistencia duravel na outbox
  const outboxStatus = classification.decision === "ENQUEUE_RITMOELA" ? "PENDING" : "NEEDS_RECONCILIATION";
  try {
    const created = await prisma.asaasWebhookForwardOutbox.create({
      data: {
        sourceAccount,
        sourceEnvironment,
        asaasEventId: eventId,
        payloadFingerprint: fingerprint,
        targetSystem: classification.targetSystem,
        event: eventName,
        externalReference: primaryExternalRef,
        payloadSanitized: sanitizedPayload as object,
        status: outboxStatus,
        lastError: classification.decision === "QUARANTINE" ? classification.reason : null,
      },
      select: { id: true, status: true, targetSystem: true },
    });

    return {
      ok: true,
      persisted: true,
      routedTo: created.targetSystem as SharedRouterTargetSystem,
      outboxId: created.id,
      outboxStatus: created.status,
      eventId: eventId ?? undefined,
      reason: classification.reason,
    };
  } catch (err: unknown) {
    if (isUniqueViolation(err) && eventId) {
      const raced = await prisma.asaasWebhookForwardOutbox.findFirst({
        where: { sourceAccount, sourceEnvironment, asaasEventId: eventId },
        select: { id: true, targetSystem: true, status: true, payloadFingerprint: true },
      });
      if (raced) {
        if (raced.payloadFingerprint !== fingerprint) {
          await prisma.asaasWebhookForwardOutbox.update({
            where: { id: raced.id },
            data: {
              targetSystem: "CONFLICT",
              status: "NEEDS_RECONCILIATION",
              lastError: "CONFLICTING_PAYLOAD_ON_CONCURRENT_EVENT_ID",
            },
          });
          return {
            ok: true,
            persisted: true,
            routedTo: "CONFLICT",
            outboxId: raced.id,
            outboxStatus: "NEEDS_RECONCILIATION",
            eventId,
          };
        }
        return {
          ok: true,
          persisted: true,
          duplicate: true,
          routedTo: raced.targetSystem as SharedRouterTargetSystem,
          outboxId: raced.id,
          outboxStatus: raced.status,
          eventId,
        };
      }
    }
    // Falha de persistencia duravel: propagar para responder HTTP 500 ao Asaas
    throw err;
  }
}
