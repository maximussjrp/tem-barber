import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import {
  getForwardOutboxMetrics,
  requeueOutboxEventForManualRetry,
  resolveUnknownOutboxEvents,
  runAsaasForwardWorker,
} from "@/lib/asaas/forward-worker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let workerRunActive = false;

function isAuthorized(request: Request): boolean {
  const configured = process.env.ASAAS_FORWARD_JOB_SECRET?.trim();
  if (!configured || configured.length < 32) return false;
  const match = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/);
  if (!match) return false;
  const a = Buffer.from(configured, "utf8");
  const b = Buffer.from(match[1], "utf8");
  return a.byteLength === b.byteLength && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  const metrics = await getForwardOutboxMetrics();
  return NextResponse.json({ ok: true, metrics });
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: { action?: string; outboxId?: string; reconciledBy?: string } = {};
  try {
    const text = await request.text();
    if (text.trim()) body = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "INVALID_JSON" }, { status: 400 });
  }

  if (body.action === "REQUEUE") {
    if (!body.outboxId || !body.reconciledBy?.trim()) {
      return NextResponse.json({ error: "OUTBOX_ID_AND_ACTOR_REQUIRED" }, { status: 400 });
    }
    const res = await requeueOutboxEventForManualRetry({
      outboxId: body.outboxId,
      reconciledBy: body.reconciledBy.trim(),
      targetSystem: "RITMOELA",
    });
    const statusCode = res.requeued
      ? 200
      : res.reason === "OWNERSHIP_CONFLICT_CANNOT_BE_REQUEUED" || res.reason === "MISSING_EVENT_ID_CANNOT_BE_REQUEUED"
      ? 409
      : 404;
    return NextResponse.json({ ok: res.requeued, ...res }, { status: statusCode });
  }

  if (workerRunActive) {
    return NextResponse.json({ error: "JOB_ALREADY_RUNNING" }, { status: 409 });
  }

  workerRunActive = true;
  try {
    const resolution = await resolveUnknownOutboxEvents({ limit: 15 });
    const worker = await runAsaasForwardWorker({ limit: 30 });
    const metrics = await getForwardOutboxMetrics();
    return NextResponse.json({ ok: true, resolution, worker, metrics });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "WORKER_EXECUTION_FAILED";
    console.error("[internal/asaas/forward-worker] erro:", msg.slice(0, 200));
    return NextResponse.json({ error: "WORKER_EXECUTION_FAILED" }, { status: 500 });
  } finally {
    workerRunActive = false;
  }
}
