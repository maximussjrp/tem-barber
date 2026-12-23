import crypto from "node:crypto";
import prisma from "@/lib/prisma";
import { AsaasWebhookPayload } from "@/lib/asaas/webhooks";

export const CANONICAL_RITMOELA_WEBHOOK_URL = "https://app.ritmoela.com.br/api/webhooks/asaas/billing";
export const CANONICAL_RITMOELA_LOOKUP_URL = "https://app.ritmoela.com.br/api/internal/asaas/ownership-lookup";

export const FORWARD_LOCK_LEASE_MS = 5 * 60 * 1000;
export const MAX_FORWARD_ATTEMPTS = 10;
const RETRY_BASE_MS = 60 * 1000;
const RETRY_MAX_MS = 60 * 60 * 1000;

let lastWorkerSuccessAt: Date | null = null;

export function computeForwardRetryDelayMs(attempts: number): number {
  const exp = RETRY_BASE_MS * Math.pow(2, Math.max(0, attempts - 1));
  return Math.min(RETRY_MAX_MS, exp);
}

export function isRitmoElaForwardEnabled(): boolean {
  return process.env.RITMOELA_FORWARD_ENABLED === "true";
}

/**
 * Valida o destino HTTPS do encaminhamento contra allowlist fechada (proibe destinos arbitrarios).
 * Somente em ambiente de teste / E2E Docker isolado explicitamente autorizado permite override interno.
 */
export function resolveAuthorizedForwardUrl(rawUrl?: string | null): string {
  const candidate = (rawUrl ?? process.env.RITMOELA_WEBHOOK_FORWARD_URL ?? CANONICAL_RITMOELA_WEBHOOK_URL).trim();
  if (candidate === CANONICAL_RITMOELA_WEBHOOK_URL) {
    return candidate;
  }
  const allowInternalE2E =
    process.env.ASAAS_FORWARD_ALLOW_INTERNAL_E2E === "true" || process.env.NODE_ENV === "test";
  if (allowInternalE2E && candidate.endsWith("/api/webhooks/asaas/billing")) {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return candidate;
    }
  }
  throw new Error("UNAUTHORIZED_FORWARD_DESTINATION");
}

export function resolveAuthorizedLookupUrl(rawUrl?: string | null): string {
  const candidate = (rawUrl ?? process.env.RITMOELA_OWNERSHIP_LOOKUP_URL ?? CANONICAL_RITMOELA_LOOKUP_URL).trim();
  if (candidate === CANONICAL_RITMOELA_LOOKUP_URL) {
    return candidate;
  }
  const allowInternalE2E =
    process.env.ASAAS_FORWARD_ALLOW_INTERNAL_E2E === "true" || process.env.NODE_ENV === "test";
  if (allowInternalE2E && candidate.endsWith("/api/internal/asaas/ownership-lookup")) {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return candidate;
    }
  }
  throw new Error("UNAUTHORIZED_LOOKUP_DESTINATION");
}

function getForwardSecret(): string {
  const secret = process.env.RITMOELA_WEBHOOK_FORWARD_SECRET?.trim();
  if (!secret || secret.length < 16) {
    throw new Error("RITMOELA_FORWARD_SECRET_NOT_CONFIGURED");
  }
  return secret;
}

export interface RitmoElaAckResponse {
  ok?: boolean;
  eventId?: string | null;
  sourceAccount?: string;
  sourceEnvironment?: string;
  persisted?: boolean;
  receiptStatus?: string;
  duplicate?: boolean;
  error?: string;
}

const DELIVERED_RECEIPT_STATUSES = new Set(["PROCESSED", "DUPLICATE", "PENDING", "PERSISTED"]);
const QUARANTINE_RECEIPT_STATUSES = new Set(["UNKNOWN_OWNERSHIP", "OWNERSHIP_CONFLICT", "FOREIGN_IGNORED"]);

/**
 * Valida o contrato explicito de confirmacao do RitmoEla.
 * HTTP 200 isolado NAO comprova entrega financeira.
 */
export function evaluateRitmoElaAck(
  httpStatus: number,
  body: RitmoElaAckResponse | null,
  expectedEventId: string | null
): {
  outcome: "DELIVERED" | "NEEDS_RECONCILIATION" | "RETRY";
  receiptStatus: string | null;
  reason: string;
} {
  if (httpStatus !== 200 || !body || body.ok !== true || body.persisted !== true) {
    return {
      outcome: "RETRY",
      receiptStatus: body?.receiptStatus ?? null,
      reason: `UNCONFIRMED_PERSISTENCE_HTTP_${httpStatus}`,
    };
  }
  if (expectedEventId && body.eventId && body.eventId !== expectedEventId) {
    return {
      outcome: "NEEDS_RECONCILIATION",
      receiptStatus: body.receiptStatus ?? null,
      reason: "ACK_EVENT_ID_MISMATCH",
    };
  }
  const receiptStatus = body.receiptStatus ?? null;
  if (receiptStatus && QUARANTINE_RECEIPT_STATUSES.has(receiptStatus)) {
    return {
      outcome: "NEEDS_RECONCILIATION",
      receiptStatus,
      reason: `RITMOELA_REJECTED_${receiptStatus}`,
    };
  }
  if (receiptStatus && DELIVERED_RECEIPT_STATUSES.has(receiptStatus)) {
    return {
      outcome: "DELIVERED",
      receiptStatus,
      reason: "CONFIRMED_PERSISTED",
    };
  }
  return {
    outcome: "RETRY",
    receiptStatus,
    reason: "MISSING_EXPLICIT_RECEIPT_STATUS",
  };
}

/**
 * Recupera leases expirados de workers interrompidos ou reiniciados.
 */
export async function recoverExpiredForwardLeases(now: Date = new Date()): Promise<number> {
  const staleBefore = new Date(now.getTime() - FORWARD_LOCK_LEASE_MS);
  const recovered = await prisma.asaasWebhookForwardOutbox.updateMany({
    where: {
      status: "PROCESSING",
      lockedAt: { lt: staleBefore },
    },
    data: {
      status: "RETRY_PENDING",
      lockedAt: null,
      lockToken: null,
      nextRetryAt: now,
      lastError: "WORKER_LEASE_EXPIRED_RECOVERED",
    },
  });
  return recovered.count;
}

/**
 * G3: Resolucao assincrona e autenticada de eventos sem externalReference (quarentena UNKNOWN).
 * Nunca dispara processamento financeiro durante a consulta; promove para PENDING apenas se
 * a titularidade exclusiva do RitmoEla for comprovada sem conflito.
 */
export async function resolveUnknownOutboxEvents(options?: {
  limit?: number;
  now?: Date;
  timeoutMs?: number;
}): Promise<{
  scanned: number;
  promotedToRitmoEla: number;
  promotedToConflict: number;
  stillUnknown: number;
  lookupErrors: number;
}> {
  if (!isRitmoElaForwardEnabled()) {
    return { scanned: 0, promotedToRitmoEla: 0, promotedToConflict: 0, stillUnknown: 0, lookupErrors: 0 };
  }

  const limit = Math.min(25, Math.max(1, options?.limit ?? 10));
  const timeoutMs = options?.timeoutMs ?? 5000;
  const lookupUrl = resolveAuthorizedLookupUrl();
  const secret = getForwardSecret();

  const unknowns = await prisma.asaasWebhookForwardOutbox.findMany({
    where: {
      targetSystem: "UNKNOWN",
      status: "NEEDS_RECONCILIATION",
      asaasEventId: { not: null },
      lastError: { in: ["UNRESOLVED_NO_EXTERNAL_REFERENCE", "UNKNOWN_EXTERNAL_REFERENCE"] },
    },
    orderBy: { createdAt: "asc" },
    take: limit,
  });

  let promotedToRitmoEla = 0;
  let promotedToConflict = 0;
  let stillUnknown = 0;
  let lookupErrors = 0;

  for (const row of unknowns) {
    const payload = row.payloadSanitized as AsaasWebhookPayload;
    const payId = payload.payment?.id?.trim() || null;
    const subId = (payload.payment?.subscription || payload.subscription?.id)?.trim() || null;
    const custId = (payload.payment?.customer || payload.subscription?.customer)?.trim() || null;

    // Revalidar localmente no Tem Barber primeiro
    const [tbSub, tbCust, tbPay] = await Promise.all([
      subId ? prisma.asaasBillingSubscription.findUnique({ where: { asaasSubscriptionId: subId }, select: { barbershopId: true } }) : Promise.resolve(null),
      custId ? prisma.asaasBillingCustomer.findUnique({ where: { asaasCustomerId: custId }, select: { barbershopId: true } }) : Promise.resolve(null),
      payId ? prisma.asaasBillingPayment.findUnique({ where: { asaasPaymentId: payId }, select: { barbershopId: true } }) : Promise.resolve(null),
    ]);
    const ownedByTemBarber = Boolean(tbSub || tbCust || tbPay);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(lookupUrl, {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          "x-ritmoela-forward-token": secret,
        },
        body: JSON.stringify({
          externalReferences: row.externalReference ? [row.externalReference] : [],
          asaasCustomerId: custId,
          asaasSubscriptionId: subId,
          asaasPaymentId: payId,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        lookupErrors++;
        continue;
      }

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        owned?: boolean;
        conflict?: boolean;
        reason?: string;
      } | null;

      if (!data?.ok) {
        lookupErrors++;
        continue;
      }

      if (data.conflict || (ownedByTemBarber && data.owned)) {
        await prisma.asaasWebhookForwardOutbox.update({
          where: { id: row.id },
          data: {
            targetSystem: "CONFLICT",
            status: "NEEDS_RECONCILIATION",
            lastError: "CROSS_SYSTEM_OWNERSHIP_CONFLICT",
          },
        });
        promotedToConflict++;
      } else if (data.owned && !ownedByTemBarber) {
        await prisma.asaasWebhookForwardOutbox.update({
          where: { id: row.id },
          data: {
            targetSystem: "RITMOELA",
            status: "PENDING",
            nextRetryAt: null,
            lastError: null,
          },
        });
        promotedToRitmoEla++;
      } else {
        stillUnknown++;
      }
    } catch {
      clearTimeout(timer);
      lookupErrors++;
    }
  }

  return {
    scanned: unknowns.length,
    promotedToRitmoEla,
    promotedToConflict,
    stillUnknown,
    lookupErrors,
  };
}

/**
 * G2: Worker assincrono de encaminhamento com claim atomico, lease recuperavel,
 * protecao contra finalizacao por worker com lease expirado, backoff e DEAD_LETTER.
 */
export async function runAsaasForwardWorker(options?: {
  limit?: number;
  now?: Date;
  timeoutMs?: number;
}): Promise<{
  forwardEnabled: boolean;
  leaseRecovered: number;
  scanned: number;
  delivered: number;
  retried: number;
  deadLettered: number;
  reconciliationRequired: number;
  lockLost: number;
}> {
  const now = options?.now ?? new Date();
  const leaseRecovered = await recoverExpiredForwardLeases(now);

  if (!isRitmoElaForwardEnabled()) {
    return {
      forwardEnabled: false,
      leaseRecovered,
      scanned: 0,
      delivered: 0,
      retried: 0,
      deadLettered: 0,
      reconciliationRequired: 0,
      lockLost: 0,
    };
  }

  const forwardUrl = resolveAuthorizedForwardUrl();
  const secret = getForwardSecret();
  const limit = Math.min(50, Math.max(1, options?.limit ?? 20));
  const timeoutMs = options?.timeoutMs ?? 10000;

  const candidates = await prisma.asaasWebhookForwardOutbox.findMany({
    where: {
      targetSystem: "RITMOELA",
      status: { in: ["PENDING", "RETRY_PENDING"] },
      attempts: { lt: MAX_FORWARD_ATTEMPTS },
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
    },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: {
      id: true,
      asaasEventId: true,
      sourceAccount: true,
      sourceEnvironment: true,
      payloadSanitized: true,
      attempts: true,
    },
  });

  let delivered = 0;
  let retried = 0;
  let deadLettered = 0;
  let reconciliationRequired = 0;
  let lockLost = 0;

  for (const candidate of candidates) {
    // Reavaliar feature flag a cada item (permite desligamento imediato em runtime)
    if (!isRitmoElaForwardEnabled()) {
      break;
    }

    const lockToken = crypto.randomUUID();
    const claimNow = options?.now ?? new Date();

    const claimed = await prisma.asaasWebhookForwardOutbox.updateMany({
      where: {
        id: candidate.id,
        status: { in: ["PENDING", "RETRY_PENDING"] },
        lockToken: null,
        attempts: { lt: MAX_FORWARD_ATTEMPTS },
        OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: claimNow } }],
      },
      data: {
        status: "PROCESSING",
        lockedAt: claimNow,
        lockToken,
        attempts: { increment: 1 },
      },
    });

    if (claimed.count !== 1) {
      continue;
    }

    const currentAttempts = candidate.attempts + 1;
    let httpStatus: number | null = null;
    let ackBody: RitmoElaAckResponse | null = null;
    let transportError: string | null = null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(forwardUrl, {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          "x-ritmoela-forward-token": secret,
          "x-asaas-source-account": candidate.sourceAccount,
          "x-asaas-source-environment": candidate.sourceEnvironment,
        },
        body: JSON.stringify(candidate.payloadSanitized),
        signal: controller.signal,
      });
      clearTimeout(timer);
      httpStatus = res.status;
      ackBody = (await res.json().catch(() => null)) as RitmoElaAckResponse | null;
    } catch (err: unknown) {
      clearTimeout(timer);
      transportError = err instanceof Error ? err.name : "FORWARD_NETWORK_ERROR";
    }

    const finishNow = options?.now ?? new Date();
    let finalData: Record<string, unknown>;
    let outcomeKind: "DELIVERED" | "RETRY" | "DEAD_LETTER" | "RECONCILIATION";

    if (transportError) {
      if (currentAttempts >= MAX_FORWARD_ATTEMPTS) {
        outcomeKind = "DEAD_LETTER";
        finalData = {
          status: "DEAD_LETTER",
          lockedAt: null,
          lockToken: null,
          nextRetryAt: null,
          lastHttpStatus: httpStatus,
          lastError: transportError,
        };
      } else {
        outcomeKind = "RETRY";
        finalData = {
          status: "RETRY_PENDING",
          lockedAt: null,
          lockToken: null,
          nextRetryAt: new Date(finishNow.getTime() + computeForwardRetryDelayMs(currentAttempts)),
          lastHttpStatus: httpStatus,
          lastError: transportError,
        };
      }
    } else {
      const evaluation = evaluateRitmoElaAck(httpStatus ?? 0, ackBody, candidate.asaasEventId);
      if (evaluation.outcome === "DELIVERED") {
        outcomeKind = "DELIVERED";
        finalData = {
          status: "DELIVERED",
          lockedAt: null,
          lockToken: null,
          nextRetryAt: null,
          lastHttpStatus: httpStatus,
          lastReceiptStatus: evaluation.receiptStatus,
          lastError: null,
          deliveredAt: finishNow,
        };
      } else if (evaluation.outcome === "NEEDS_RECONCILIATION") {
        outcomeKind = "RECONCILIATION";
        finalData = {
          status: "NEEDS_RECONCILIATION",
          lockedAt: null,
          lockToken: null,
          nextRetryAt: null,
          lastHttpStatus: httpStatus,
          lastReceiptStatus: evaluation.receiptStatus,
          lastError: evaluation.reason,
        };
      } else if (currentAttempts >= MAX_FORWARD_ATTEMPTS) {
        outcomeKind = "DEAD_LETTER";
        finalData = {
          status: "DEAD_LETTER",
          lockedAt: null,
          lockToken: null,
          nextRetryAt: null,
          lastHttpStatus: httpStatus,
          lastReceiptStatus: evaluation.receiptStatus,
          lastError: evaluation.reason,
        };
      } else {
        outcomeKind = "RETRY";
        finalData = {
          status: "RETRY_PENDING",
          lockedAt: null,
          lockToken: null,
          nextRetryAt: new Date(finishNow.getTime() + computeForwardRetryDelayMs(currentAttempts)),
          lastHttpStatus: httpStatus,
          lastReceiptStatus: evaluation.receiptStatus,
          lastError: evaluation.reason,
        };
      }
    }

    // Protecao contra finalizacao por worker com lease expirado: exige lockToken exclusivo ativo!
    const finalized = await prisma.asaasWebhookForwardOutbox.updateMany({
      where: {
        id: candidate.id,
        status: "PROCESSING",
        lockToken,
      },
      data: finalData,
    });

    if (finalized.count !== 1) {
      lockLost++;
      continue;
    }

    if (outcomeKind === "DELIVERED") delivered++;
    else if (outcomeKind === "RETRY") retried++;
    else if (outcomeKind === "DEAD_LETTER") deadLettered++;
    else reconciliationRequired++;
  }

  lastWorkerSuccessAt = new Date();

  return {
    forwardEnabled: true,
    leaseRecovered,
    scanned: candidates.length,
    delivered,
    retried,
    deadLettered,
    reconciliationRequired,
    lockLost,
  };
}

/**
 * Reenvio manual autorizado e auditado de eventos em DEAD_LETTER ou NEEDS_RECONCILIATION.
 * Nunca permite ignorar conflitos de titularidade (CONFLICT / OWNERSHIP_CONFLICT / DISPUTE)
 * nem eventos sem asaasEventId valido.
 */
export async function requeueOutboxEventForManualRetry(params: {
  outboxId: string;
  reconciledBy: string;
  targetSystem?: "RITMOELA";
  now?: Date;
}): Promise<{ requeued: boolean; reason?: string }> {
  const now = params.now ?? new Date();
  const existing = await prisma.asaasWebhookForwardOutbox.findUnique({
    where: { id: params.outboxId },
    select: {
      id: true,
      asaasEventId: true,
      targetSystem: true,
      status: true,
      lastReceiptStatus: true,
      lastError: true,
    },
  });

  if (!existing) {
    return { requeued: false, reason: "NOT_ELIGIBLE_OR_NOT_FOUND" };
  }

  if (!existing.asaasEventId) {
    return { requeued: false, reason: "MISSING_EVENT_ID_CANNOT_BE_REQUEUED" };
  }

  const errUpper = (existing.lastError || "").toUpperCase();
  if (
    existing.targetSystem === "CONFLICT" ||
    existing.lastReceiptStatus === "OWNERSHIP_CONFLICT" ||
    errUpper.includes("CONFLICT") ||
    errUpper.includes("DISPUTE")
  ) {
    return { requeued: false, reason: "OWNERSHIP_CONFLICT_CANNOT_BE_REQUEUED" };
  }

  const updated = await prisma.asaasWebhookForwardOutbox.updateMany({
    where: {
      id: params.outboxId,
      targetSystem: { not: "CONFLICT" },
      status: { in: ["DEAD_LETTER", "NEEDS_RECONCILIATION", "RETRY_PENDING"] },
    },
    data: {
      ...(params.targetSystem ? { targetSystem: params.targetSystem } : {}),
      status: "PENDING",
      attempts: 0,
      nextRetryAt: null,
      lockedAt: null,
      lockToken: null,
      lastError: null,
      reconciledBy: params.reconciledBy,
      reconciledAt: now,
    },
  });
  return updated.count === 1 ? { requeued: true } : { requeued: false, reason: "NOT_ELIGIBLE_OR_NOT_FOUND" };
}

/**
 * G4: Monitoramento operacional da fila de encaminhamento.
 */
export async function getForwardOutboxMetrics(now: Date = new Date()) {
  const grouped = await prisma.asaasWebhookForwardOutbox.groupBy({
    by: ["status"],
    _count: { _all: true },
  });

  const counts: Record<string, number> = {
    PENDING: 0,
    PROCESSING: 0,
    DELIVERED: 0,
    RETRY_PENDING: 0,
    DEAD_LETTER: 0,
    NEEDS_RECONCILIATION: 0,
  };
  for (const row of grouped) {
    counts[row.status] = row._count._all;
  }

  const oldestPending = await prisma.asaasWebhookForwardOutbox.findFirst({
    where: { status: { in: ["PENDING", "RETRY_PENDING", "PROCESSING"] } },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });

  const oldestPendingAgeSeconds = oldestPending
    ? Math.max(0, Math.floor((now.getTime() - oldestPending.createdAt.getTime()) / 1000))
    : 0;

  return {
    forwardEnabled: isRitmoElaForwardEnabled(),
    counts,
    oldestPendingAgeSeconds,
    lastWorkerSuccessAt: lastWorkerSuccessAt?.toISOString() ?? null,
  };
}
