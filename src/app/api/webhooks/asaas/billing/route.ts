import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { routeIncomingAsaasWebhook } from "@/lib/asaas/shared-router";

function timingSafeTokenMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function POST(request: NextRequest) {
  const tokenConfigured = process.env.ASAAS_WEBHOOK_TOKEN?.trim();

  // 1. Validar se o token do webhook está configurado no ambiente do servidor (fail-closed)
  if (!tokenConfigured || tokenConfigured.length < 8) {
    return NextResponse.json(
      { error: "WEBHOOK_TOKEN_NOT_CONFIGURED", message: "ASAAS_WEBHOOK_TOKEN não configurado no servidor." },
      { status: 401 }
    );
  }

  // 2. Validar o header asaas-access-token enviado pelo Asaas em tempo constante
  const requestToken = request.headers.get("asaas-access-token")?.trim();
  if (!requestToken || !timingSafeTokenMatch(requestToken, tokenConfigured)) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "Token de acesso do webhook inválido ou ausente." },
      { status: 401 }
    );
  }

  // 3. Ler e validar payload JSON
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "Corpo da requisição não é um JSON válido." },
      { status: 400 }
    );
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { error: "INVALID_PAYLOAD", message: "Payload do webhook inválido." },
      { status: 400 }
    );
  }

  // 4. Rotear e persistir duravelmente ANTES de confirmar HTTP 200 ao Asaas
  // (zero chamadas HTTP sincronas ao RitmoEla durante a recepcao)
  try {
    const result = await routeIncomingAsaasWebhook(body);
    if (!result.persisted) {
      return NextResponse.json(
        { ok: false, persisted: false, error: result.error ?? "WEBHOOK_PERSISTENCE_FAILED" },
        { status: 500 }
      );
    }
    if (result.routedTo === "TEM_BARBER" && result.duplicate) {
      return NextResponse.json(
        { ok: true, duplicate: true, eventId: result.eventId },
        { status: 200 }
      );
    }
    return NextResponse.json(result, { status: 200 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "UNHANDLED_WEBHOOK_ERROR";
    console.error("[asaas/webhook] Falha antes da persistencia duravel:", msg.slice(0, 200));
    return NextResponse.json(
      { ok: false, persisted: false, error: "WEBHOOK_PERSISTENCE_FAILED" },
      { status: 500 }
    );
  }
}
