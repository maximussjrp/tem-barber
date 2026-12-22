import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { prismaMock, processAsaasWebhookPayloadMock, fetchMock } = vi.hoisted(() => ({
  prismaMock: {
    barbershop: { findUnique: vi.fn() },
    asaasBillingCustomer: { findUnique: vi.fn() },
    asaasBillingSubscription: { findUnique: vi.fn() },
    asaasBillingPayment: { findUnique: vi.fn() },
    asaasWebhookEvent: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    asaasWebhookForwardOutbox: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      groupBy: vi.fn(),
    },
  },
  processAsaasWebhookPayloadMock: vi.fn(),
  fetchMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ default: prismaMock }));
vi.mock("@/lib/asaas/webhooks", () => ({
  processAsaasWebhookPayload: processAsaasWebhookPayloadMock,
}));

import { POST as postWebhook } from "@/app/api/webhooks/asaas/billing/route";
import {
  GET as getForwardWorker,
  POST as postForwardWorker,
} from "@/app/api/internal/asaas/forward-worker/route";
import {
  classifySharedAsaasWebhookEvent,
  computeAsaasFinancialFingerprint,
  routeIncomingAsaasWebhook,
} from "@/lib/asaas/shared-router";
import {
  evaluateRitmoElaAck,
  getForwardOutboxMetrics,
  recoverExpiredForwardLeases,
  requeueOutboxEventForManualRetry,
  resolveAuthorizedForwardUrl,
  resolveUnknownOutboxEvents,
  runAsaasForwardWorker,
} from "@/lib/asaas/forward-worker";

const WEBHOOK_TOKEN = "tb_asaas_webhook_secret_token_123456";
const FORWARD_TOKEN = "re_forward_secret_token_0123456789abcdef";
const WORKER_SECRET = "tb_worker_internal_secret_0123456789abcdef";

describe("P7.2 — Roteador Compartilhado Asaas (Tem Barber -> RitmoEla)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("ASAAS_WEBHOOK_TOKEN", WEBHOOK_TOKEN);
    vi.stubEnv("RITMOELA_WEBHOOK_FORWARD_SECRET", FORWARD_TOKEN);
    vi.stubEnv("ASAAS_FORWARD_JOB_SECRET", WORKER_SECRET);
    vi.stubEnv("RITMOELA_FORWARD_ENABLED", "false");
    globalThis.fetch = fetchMock;

    prismaMock.barbershop.findUnique.mockResolvedValue(null);
    prismaMock.asaasBillingCustomer.findUnique.mockResolvedValue(null);
    prismaMock.asaasBillingSubscription.findUnique.mockResolvedValue(null);
    prismaMock.asaasBillingPayment.findUnique.mockResolvedValue(null);
    prismaMock.asaasWebhookEvent.findFirst.mockResolvedValue(null);
    prismaMock.asaasWebhookForwardOutbox.findUnique.mockResolvedValue(null);
    prismaMock.asaasWebhookForwardOutbox.findMany.mockResolvedValue([]);
    prismaMock.asaasWebhookForwardOutbox.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: "outbox-1",
        ...data,
      })
    );
    prismaMock.asaasWebhookForwardOutbox.update.mockResolvedValue({ id: "outbox-1" });
    prismaMock.asaasWebhookForwardOutbox.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.asaasWebhookForwardOutbox.groupBy.mockResolvedValue([]);
    prismaMock.asaasWebhookForwardOutbox.findFirst.mockResolvedValue(null);
    processAsaasWebhookPayloadMock.mockResolvedValue({
      ok: true,
      eventId: "evt_tb_1",
      status: "PROCESSED",
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // =========================================================================
  // G1 — Autenticacao, Classificacao e Outbox Duravel
  // =========================================================================

  it("1. Autenticacao fail-closed no webhook Asaas (401 sem token ou token invalido)", async () => {
    const reqBad = new NextRequest("https://app.tembarber.com.br/api/webhooks/asaas/billing", {
      method: "POST",
      headers: { "Content-Type": "application/json", "asaas-access-token": "wrong_token" },
      body: JSON.stringify({ id: "evt_1", event: "PAYMENT_RECEIVED" }),
    });
    expect((await postWebhook(reqBad)).status).toBe(401);
    expect(processAsaasWebhookPayloadMock).not.toHaveBeenCalled();
    expect(prismaMock.asaasWebhookForwardOutbox.create).not.toHaveBeenCalled();
  });

  it("2. Evento legitimo do Tem Barber (tb_*) e processado localmente sem gravar na outbox e sem HTTP sincrono", async () => {
    prismaMock.barbershop.findUnique.mockResolvedValueOnce({ id: "tb-shop-1" });

    const req = new NextRequest("https://app.tembarber.com.br/api/webhooks/asaas/billing", {
      method: "POST",
      headers: { "Content-Type": "application/json", "asaas-access-token": WEBHOOK_TOKEN },
      body: JSON.stringify({
        id: "evt_tb_ok_1",
        event: "PAYMENT_RECEIVED",
        payment: { id: "pay_tb_1", externalReference: "tb_barbershop_tb-shop-1", value: 49.9 },
      }),
    });

    const res = await postWebhook(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, routedTo: "TEM_BARBER" });
    expect(processAsaasWebhookPayloadMock).toHaveBeenCalledTimes(1);
    expect(prismaMock.asaasWebhookForwardOutbox.create).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("3. Evento legitimo do RitmoEla (re_* e ritmoela:op:*) persiste na outbox (PENDING) com ZERO mutacao no Tem Barber e ZERO HTTP sincrono", async () => {
    const req = new NextRequest("https://app.tembarber.com.br/api/webhooks/asaas/billing", {
      method: "POST",
      headers: { "Content-Type": "application/json", "asaas-access-token": WEBHOOK_TOKEN },
      body: JSON.stringify({
        id: "evt_re_ok_1",
        event: "PAYMENT_RECEIVED",
        payment: {
          id: "pay_re_1",
          customer: "cus_re_1",
          subscription: "sub_re_1",
          externalReference: "re_barbershop_re-shop-1",
          value: 79.9,
        },
      }),
    });

    const res = await postWebhook(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      ok: true,
      routedTo: "RITMOELA",
      outboxStatus: "PENDING",
      persisted: true,
    });
    expect(processAsaasWebhookPayloadMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(prismaMock.asaasWebhookForwardOutbox.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          asaasEventId: "evt_re_ok_1",
          targetSystem: "RITMOELA",
          status: "PENDING",
        }),
      })
    );
  });

  it("4. Referencia legada do Tem Barber (UUID nu existente no banco) continua sendo processada no Tem Barber", async () => {
    const legacyUuid = "550e8400-e29b-41d4-a716-446655440000";
    prismaMock.barbershop.findUnique.mockResolvedValueOnce({ id: legacyUuid });

    const classification = await classifySharedAsaasWebhookEvent({
      id: "evt_tb_legacy_1",
      event: "PAYMENT_CONFIRMED",
      payment: { id: "pay_leg_1", externalReference: legacyUuid, value: 49.9 },
    });
    expect(classification.decision).toBe("PROCESS_TEM_BARBER");
  });

  it("5. Evento sem ID valido e preservado em quarentena (NEEDS_RECONCILIATION) sem mutacao financeira", async () => {
    const res = await routeIncomingAsaasWebhook({
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_noid_1", value: 99 },
    });

    expect(res).toMatchObject({
      ok: true,
      routedTo: "UNKNOWN",
      outboxStatus: "NEEDS_RECONCILIATION",
      persisted: true,
    });
    expect(processAsaasWebhookPayloadMock).not.toHaveBeenCalled();
    expect(prismaMock.asaasWebhookForwardOutbox.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          targetSystem: "UNKNOWN",
          status: "NEEDS_RECONCILIATION",
          lastError: "MISSING_OR_INVALID_EVENT_ID",
        }),
      })
    );
  });

  it("6. Identificadores conflitantes (re_* com customer pertencente ao Tem Barber) vao para quarentena sem mutacao financeira", async () => {
    prismaMock.asaasBillingCustomer.findUnique.mockResolvedValueOnce({ barbershopId: "tb-shop-1" });

    const res = await routeIncomingAsaasWebhook({
      id: "evt_conflict_sys_1",
      event: "PAYMENT_RECEIVED",
      payment: {
        id: "pay_conf_1",
        customer: "cus_belongs_to_tb",
        externalReference: "re_barbershop_re-shop-1",
        value: 79.9,
      },
    });

    expect(res).toMatchObject({
      ok: true,
      routedTo: "CONFLICT",
      outboxStatus: "NEEDS_RECONCILIATION",
      persisted: true,
    });
    expect(processAsaasWebhookPayloadMock).not.toHaveBeenCalled();
    expect(prismaMock.asaasWebhookForwardOutbox.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          targetSystem: "CONFLICT",
          status: "NEEDS_RECONCILIATION",
        }),
      })
    );
  });

  it("7. Mesmo evento disputando fluxos Tem Barber e RitmoEla impede processamento duplo entre os dois sistemas", async () => {
    // Caso A: evento ja existe em asaas_webhook_events (Tem Barber) e chega com re_*
    prismaMock.asaasWebhookEvent.findFirst.mockResolvedValueOnce({
      id: "tb-evt-row-1",
      processingStatus: "PROCESSED",
    });

    const resA = await routeIncomingAsaasWebhook({
      id: "evt_dispute_1",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_1", externalReference: "re_barbershop_re-shop-1", value: 79.9 },
    });
    expect(resA).toMatchObject({
      ok: true,
      routedTo: "CONFLICT",
      outboxStatus: "NEEDS_RECONCILIATION",
    });
    expect(processAsaasWebhookPayloadMock).not.toHaveBeenCalled();

    // Caso B: evento ja existe na outbox (RitmoEla) e chega classificado como Tem Barber
    prismaMock.asaasWebhookEvent.findFirst.mockResolvedValueOnce(null);
    prismaMock.barbershop.findUnique.mockResolvedValueOnce({ id: "tb-shop-1" });
    prismaMock.asaasWebhookForwardOutbox.findFirst.mockResolvedValueOnce({
      id: "outbox-existing",
      targetSystem: "RITMOELA",
      status: "PENDING",
      payloadFingerprint: "fp_other",
    });

    const resB = await routeIncomingAsaasWebhook({
      id: "evt_dispute_2",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_2", externalReference: "tb_barbershop_tb-shop-1", value: 49.9 },
    });
    expect(resB).toMatchObject({
      ok: true,
      routedTo: "CONFLICT",
      outboxStatus: "NEEDS_RECONCILIATION",
    });
    expect(processAsaasWebhookPayloadMock).not.toHaveBeenCalled();
  });

  it("8. Mesmo ID de evento com payload financeiro conflitante vai para NEEDS_RECONCILIATION; duplicata identica e idempotente", async () => {
    const payload1 = {
      id: "evt_fp_1",
      event: "PAYMENT_RECEIVED",
      payment: { id: "pay_re_1", customer: "cus_re_1", value: 79.9, externalReference: "re_barbershop_shop-1" },
    };
    const fp1 = computeAsaasFinancialFingerprint(payload1);

    // Duplicata identica -> idempotente
    prismaMock.asaasWebhookForwardOutbox.findFirst.mockResolvedValueOnce({
      id: "outbox-fp-1",
      status: "PENDING",
      targetSystem: "RITMOELA",
      payloadFingerprint: fp1,
    });
    const dupRes = await routeIncomingAsaasWebhook(payload1);
    expect(dupRes).toMatchObject({ ok: true, duplicate: true, outboxStatus: "PENDING" });
    expect(prismaMock.asaasWebhookForwardOutbox.update).not.toHaveBeenCalled();

    // Mesmo ID com valor financeiro diferente -> conflito
    prismaMock.asaasWebhookForwardOutbox.findFirst.mockResolvedValueOnce({
      id: "outbox-fp-1",
      status: "PENDING",
      targetSystem: "RITMOELA",
      payloadFingerprint: fp1,
    });
    const conflictRes = await routeIncomingAsaasWebhook({
      ...payload1,
      payment: { ...payload1.payment, value: 999.99 },
    });
    expect(conflictRes).toMatchObject({
      ok: true,
      routedTo: "CONFLICT",
      outboxStatus: "NEEDS_RECONCILIATION",
    });
    expect(prismaMock.asaasWebhookForwardOutbox.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          targetSystem: "CONFLICT",
          status: "NEEDS_RECONCILIATION",
          lastError: "CONFLICTING_PAYLOAD_FOR_EXISTING_EVENT_ID",
        }),
      })
    );
  });

  it("9. Falha de banco durante classificacao ou persistencia da outbox retorna HTTP 500 (nunca 200 sem persistencia duravel)", async () => {
    prismaMock.asaasBillingCustomer.findUnique.mockRejectedValueOnce(new Error("DB_CONN_LOST"));

    const req = new NextRequest("https://app.tembarber.com.br/api/webhooks/asaas/billing", {
      method: "POST",
      headers: { "Content-Type": "application/json", "asaas-access-token": WEBHOOK_TOKEN },
      body: JSON.stringify({
        id: "evt_db_err_1",
        event: "PAYMENT_RECEIVED",
        payment: { id: "pay_1", customer: "cus_1" },
      }),
    });

    const res = await postWebhook(req);
    expect(res.status).toBe(500);
    expect((await res.json()).persisted).toBe(false);
    expect(processAsaasWebhookPayloadMock).not.toHaveBeenCalled();
  });

  // =========================================================================
  // G2 — Worker Assincrono, Lease, ACK Explicito, Feature Flag e Rollback
  // =========================================================================

  it("10. Destino do worker e restrito ao endpoint HTTPS autorizado (rejeita destino arbitrario e HTTP em producao)", () => {
    expect(resolveAuthorizedForwardUrl()).toBe("https://app.ritmoela.com.br/api/webhooks/asaas/billing");

    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ASAAS_FORWARD_ALLOW_INTERNAL_E2E", "false");
    expect(() => resolveAuthorizedForwardUrl("https://evil.example.com/hook")).toThrow(
      "UNAUTHORIZED_FORWARD_DESTINATION"
    );
    expect(() =>
      resolveAuthorizedForwardUrl("http://app.ritmoela.com.br/api/webhooks/asaas/billing")
    ).toThrow("UNAUTHORIZED_FORWARD_DESTINATION");
  });

  it("11. Contrato de ACK explicito: HTTP 200 isolado NAO marca DELIVERED; DUPLICATE marca DELIVERED; UNKNOWN/CONFLICT marca NEEDS_RECONCILIATION", () => {
    expect(
      evaluateRitmoElaAck(
        200,
        { ok: true, eventId: "evt_1", persisted: true, receiptStatus: "PROCESSED" },
        "evt_1"
      )
    ).toMatchObject({ outcome: "DELIVERED", receiptStatus: "PROCESSED" });

    expect(
      evaluateRitmoElaAck(
        200,
        { ok: true, eventId: "evt_1", persisted: true, receiptStatus: "DUPLICATE" },
        "evt_1"
      )
    ).toMatchObject({ outcome: "DELIVERED", receiptStatus: "DUPLICATE" });

    // HTTP 200 sem persisted=true -> RETRY (nunca DELIVERED!)
    expect(evaluateRitmoElaAck(200, { ok: true }, "evt_1")).toMatchObject({
      outcome: "RETRY",
      reason: "UNCONFIRMED_PERSISTENCE_HTTP_200",
    });

    // UNKNOWN_OWNERSHIP / OWNERSHIP_CONFLICT / FOREIGN_IGNORED -> NEEDS_RECONCILIATION
    expect(
      evaluateRitmoElaAck(
        200,
        { ok: true, eventId: "evt_1", persisted: true, receiptStatus: "UNKNOWN_OWNERSHIP" },
        "evt_1"
      )
    ).toMatchObject({ outcome: "NEEDS_RECONCILIATION" });

    expect(
      evaluateRitmoElaAck(
        200,
        { ok: true, eventId: "evt_1", persisted: true, receiptStatus: "OWNERSHIP_CONFLICT" },
        "evt_1"
      )
    ).toMatchObject({ outcome: "NEEDS_RECONCILIATION" });

    expect(
      evaluateRitmoElaAck(
        200,
        { ok: true, eventId: "evt_1", persisted: true, receiptStatus: "FOREIGN_IGNORED" },
        "evt_1"
      )
    ).toMatchObject({ outcome: "NEEDS_RECONCILIATION" });
  });

  it("12. Feature flag RITMOELA_FORWARD_ENABLED=false (Rollback Nivel 1) pausa encaminhamento preservando eventos PENDING", async () => {
    vi.stubEnv("RITMOELA_FORWARD_ENABLED", "false");
    const summary = await runAsaasForwardWorker();
    expect(summary.forwardEnabled).toBe(false);
    expect(summary.scanned).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("13. Worker com lease expirado (lockLost) nao sobrescreve entrega ja retomada por outro worker", async () => {
    vi.stubEnv("RITMOELA_FORWARD_ENABLED", "true");
    prismaMock.asaasWebhookForwardOutbox.findMany.mockResolvedValueOnce([
      {
        id: "outbox-lease-1",
        asaasEventId: "evt_lease_1",
        sourceAccount: "shared_tembarber_prod",
        sourceEnvironment: "production",
        payloadSanitized: { id: "evt_lease_1", event: "PAYMENT_RECEIVED" },
        attempts: 0,
      },
    ]);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          eventId: "evt_lease_1",
          persisted: true,
          receiptStatus: "PROCESSED",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    // recoverExpiredForwardLeases -> 0; claim -> 1; finalize DELIVERED com lockToken expirado -> 0
    prismaMock.asaasWebhookForwardOutbox.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const summary = await runAsaasForwardWorker();
    expect(summary.scanned).toBe(1);
    expect(summary.delivered).toBe(0);
    expect(summary.lockLost).toBe(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://app.ritmoela.com.br/api/webhooks/asaas/billing",
      expect.objectContaining({ redirect: "error" })
    );
  });

  it("14. Perda de resposta apos persistencia no RitmoEla -> timeout -> reenvio recebe DUPLICATE -> marca DELIVERED sem duplicar efeito", async () => {
    vi.stubEnv("RITMOELA_FORWARD_ENABLED", "true");
    const row = {
      id: "outbox-timeout-1",
      asaasEventId: "evt_timeout_1",
      sourceAccount: "shared_tembarber_prod",
      sourceEnvironment: "production",
      payloadSanitized: { id: "evt_timeout_1", event: "PAYMENT_RECEIVED" },
      attempts: 0,
    };

    // Tentativa 1: timeout de rede apos RitmoEla persistir
    prismaMock.asaasWebhookForwardOutbox.findMany.mockResolvedValueOnce([row]);
    fetchMock.mockRejectedValueOnce(new Error("ABORT_TIMEOUT"));
    const run1 = await runAsaasForwardWorker();
    expect(run1.retried).toBe(1);
    expect(run1.delivered).toBe(0);

    // Tentativa 2: reenvio recebe DUPLICATE do RitmoEla -> DELIVERED
    prismaMock.asaasWebhookForwardOutbox.findMany.mockResolvedValueOnce([{ ...row, attempts: 1 }]);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          eventId: "evt_timeout_1",
          persisted: true,
          receiptStatus: "DUPLICATE",
          duplicate: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    const run2 = await runAsaasForwardWorker();
    expect(run2.delivered).toBe(1);
  });

  it("15. Esgotamento de tentativas move evento para DEAD_LETTER e reenvio manual auditado recoloca em PENDING", async () => {
    vi.stubEnv("RITMOELA_FORWARD_ENABLED", "true");
    prismaMock.asaasWebhookForwardOutbox.findMany.mockResolvedValueOnce([
      {
        id: "outbox-dlq-1",
        asaasEventId: "evt_dlq_1",
        sourceAccount: "shared_tembarber_prod",
        sourceEnvironment: "production",
        payloadSanitized: { id: "evt_dlq_1", event: "PAYMENT_RECEIVED" },
        attempts: 9,
      },
    ]);
    fetchMock.mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }));

    const run = await runAsaasForwardWorker();
    expect(run.deadLettered).toBe(1);

    // Reenvio manual auditado
    prismaMock.asaasWebhookForwardOutbox.findUnique.mockResolvedValueOnce({
      id: "outbox-dlq-1",
      asaasEventId: "evt_dlq_1",
      targetSystem: "RITMOELA",
      status: "DEAD_LETTER",
      lastReceiptStatus: null,
      lastError: "HTTP_503",
    });
    const requeue = await requeueOutboxEventForManualRetry({
      outboxId: "outbox-dlq-1",
      reconciledBy: "owner@ritmoela.com.br",
    });
    expect(requeue).toEqual({ requeued: true });
    expect(prismaMock.asaasWebhookForwardOutbox.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "PENDING",
          attempts: 0,
          reconciledBy: "owner@ritmoela.com.br",
        }),
      })
    );
  });

  it("16. Recuperacao de leases expirados apos reboot/crash recoloca PROCESSING expirados em RETRY_PENDING", async () => {
    prismaMock.asaasWebhookForwardOutbox.updateMany.mockResolvedValueOnce({ count: 3 });
    const recovered = await recoverExpiredForwardLeases();
    expect(recovered).toBe(3);
  });

  // =========================================================================
  // G3 — Resolucao Assincrona de Eventos sem externalReference
  // =========================================================================

  it("17. Resolucao assincrona promove evento UNKNOWN sem externalReference quando RitmoEla confirma titularidade; resiliente a falhas", async () => {
    vi.stubEnv("RITMOELA_FORWARD_ENABLED", "true");
    prismaMock.asaasWebhookForwardOutbox.findMany.mockResolvedValueOnce([
      {
        id: "outbox-unk-1",
        asaasEventId: "evt_unk_re_1",
        externalReference: null,
        payloadSanitized: {
          id: "evt_unk_re_1",
          event: "PAYMENT_RECEIVED",
          payment: { id: "pay_re_no_ref", customer: "cus_re_99", subscription: "sub_re_99" },
        },
        attempts: 0,
      },
      {
        id: "outbox-unk-2",
        asaasEventId: "evt_unk_fail_1",
        externalReference: null,
        payloadSanitized: {
          id: "evt_unk_fail_1",
          event: "PAYMENT_RECEIVED",
          payment: { id: "pay_fail_1", customer: "cus_fail_1" },
        },
        attempts: 0,
      },
    ]);

    // Evento 1: RitmoEla confirma titularidade read-only
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ ok: true, owned: true, conflict: false, reason: "OWNED_BY_RITMOELA" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    // Evento 2: RitmoEla indisponivel (503) -> mantem em NEEDS_RECONCILIATION sem quebrar o lote
    fetchMock.mockResolvedValueOnce(new Response("Unavailable", { status: 503 }));

    const res = await resolveUnknownOutboxEvents();
    expect(res).toEqual({
      scanned: 2,
      promotedToRitmoEla: 1,
      promotedToConflict: 0,
      stillUnknown: 0,
      lookupErrors: 1,
    });
    expect(prismaMock.asaasWebhookForwardOutbox.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "outbox-unk-1" },
        data: expect.objectContaining({
          targetSystem: "RITMOELA",
          status: "PENDING",
        }),
      })
    );
  });

  // =========================================================================
  // G4 — Autenticacao do Endpoint Interno do Worker e Monitoramento
  // =========================================================================

  it("18. Endpoint interno do worker exige Bearer ASAAS_FORWARD_JOB_SECRET (401 fail-closed) e expoe metricas de monitoramento", async () => {
    const unauthReq = new NextRequest("https://app.tembarber.com.br/api/internal/asaas/forward-worker", {
      method: "GET",
    });
    expect((await getForwardWorker(unauthReq)).status).toBe(401);

    prismaMock.asaasWebhookForwardOutbox.groupBy.mockResolvedValueOnce([
      { status: "PENDING", _count: { _all: 2 } },
      { status: "DELIVERED", _count: { _all: 5 } },
      { status: "DEAD_LETTER", _count: { _all: 1 } },
    ]);
    prismaMock.asaasWebhookForwardOutbox.findFirst.mockResolvedValueOnce({
      createdAt: new Date(Date.now() - 120_000),
    });

    const authGet = new NextRequest("https://app.tembarber.com.br/api/internal/asaas/forward-worker", {
      method: "GET",
      headers: { Authorization: `Bearer ${WORKER_SECRET}` },
    });
    const res = await getForwardWorker(authGet);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.metrics.counts).toMatchObject({
      PENDING: 2,
      PROCESSING: 0,
      DELIVERED: 5,
      RETRY_PENDING: 0,
      DEAD_LETTER: 1,
      NEEDS_RECONCILIATION: 0,
    });
    expect(body.metrics.oldestPendingAgeSeconds).toBeGreaterThanOrEqual(115);

    // POST autorizado executa ciclo e retorna 200
    const authPost = new NextRequest("https://app.tembarber.com.br/api/internal/asaas/forward-worker", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${WORKER_SECRET}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    const postRes = await postForwardWorker(authPost);
    expect(postRes.status).toBe(200);
    expect((await postRes.json()).ok).toBe(true);

    const directMetrics = await getForwardOutboxMetrics();
    expect(directMetrics.forwardEnabled).toBe(false);
  });

  it("19. G1.4: Reenvio manual bloqueia eventos com conflito de titularidade (HTTP 409) e preserva quarentena", async () => {
    prismaMock.asaasWebhookForwardOutbox.findUnique.mockResolvedValueOnce({
      id: "outbox-conflict-1",
      asaasEventId: "evt_conf_1",
      targetSystem: "CONFLICT",
      status: "NEEDS_RECONCILIATION",
      lastReceiptStatus: "OWNERSHIP_CONFLICT",
      lastError: "CROSS_SYSTEM_EVENT_ID_DISPUTE",
    });

    const res = await requeueOutboxEventForManualRetry({
      outboxId: "outbox-conflict-1",
      reconciledBy: "owner@ritmoela.com.br",
    });
    expect(res).toEqual({ requeued: false, reason: "OWNERSHIP_CONFLICT_CANNOT_BE_REQUEUED" });
    expect(prismaMock.asaasWebhookForwardOutbox.updateMany).not.toHaveBeenCalled();

    // Via endpoint HTTP interno -> 409 Conflict
    prismaMock.asaasWebhookForwardOutbox.findUnique.mockResolvedValueOnce({
      id: "outbox-conflict-1",
      asaasEventId: "evt_conf_1",
      targetSystem: "CONFLICT",
      status: "NEEDS_RECONCILIATION",
      lastReceiptStatus: "OWNERSHIP_CONFLICT",
      lastError: "CROSS_SYSTEM_EVENT_ID_DISPUTE",
    });
    const req = new NextRequest("https://app.tembarber.com.br/api/internal/asaas/forward-worker", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${WORKER_SECRET}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        action: "REQUEUE",
        outboxId: "outbox-conflict-1",
        reconciledBy: "owner@ritmoela.com.br",
      }),
    });
    const httpRes = await postForwardWorker(req);
    expect(httpRes.status).toBe(409);
  });
});
