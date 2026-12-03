import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";

const {
  mockGetMemberSession,
  mockGetMemberCheckoutContext,
  mockMemberCheckoutPayNow,
  mockMemberCheckoutLeaveForCash,
  mockPrismaTransaction,
} = vi.hoisted(() => ({
  mockGetMemberSession: vi.fn(),
  mockGetMemberCheckoutContext: vi.fn(),
  mockMemberCheckoutPayNow: vi.fn(),
  mockMemberCheckoutLeaveForCash: vi.fn(),
  mockPrismaTransaction: vi.fn(),
}));

vi.mock("@/lib/member-api-auth", () => ({
  getMemberSession: mockGetMemberSession,
}));

vi.mock("@/lib/operations/member-checkout", () => ({
  getMemberCheckoutContext: mockGetMemberCheckoutContext,
  memberCheckoutPayNow: mockMemberCheckoutPayNow,
  memberCheckoutLeaveForCash: mockMemberCheckoutLeaveForCash,
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    $transaction: mockPrismaTransaction,
  },
}));

import { POST } from "@/app/api/member/agenda/[id]/checkout/route";
import { OperationalError } from "@/lib/operations/comandas";

function makeP2002Error() {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed on the fields: (`appointment_id`)", {
    code: "P2002",
    clientVersion: "7.8.0",
  });
}

function makePostRequest(body: Record<string, unknown>) {
  return new NextRequest("http://localhost:3000/api/member/agenda/appt-1/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("G5.1 - POST /api/member/agenda/[id]/checkout (P2002 Concurrency Hardening)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMemberSession.mockResolvedValue({
      error: null,
      data: {
        userId: "user-1",
        barbershopId: "shop-a",
        memberId: "member-a",
        role: "BARBER",
      },
    });
    mockPrismaTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb({}));
  });

  it("1. P2002 em pay_now com comanda já CLOSED e paga retorna 200 idempotente", async () => {
    mockMemberCheckoutPayNow.mockRejectedValueOnce(makeP2002Error());
    mockGetMemberCheckoutContext.mockResolvedValueOnce({
      operationalState: "COMPLETED",
      comanda: {
        id: "comanda-1",
        status: "CLOSED",
        total: "65.00",
        paidTotal: "65.00",
        remainingTotal: "0.00",
      },
      payments: [{ id: "pay-1", method: "PIX", amount: "65.00" }],
    });

    const res = await POST(
      makePostRequest({ mode: "pay_now", method: "PIX", idempotencyKey: "k-2" }),
      { params: Promise.resolve({ id: "appt-1" }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.idempotent).toBe(true);
    expect(mockGetMemberCheckoutContext).toHaveBeenCalledWith(expect.anything(), "appt-1", "shop-a", "member-a");
  });

  it("2. P2002 em leave_for_cash com comanda já AWAITING_PAYMENT retorna 200 idempotente", async () => {
    mockMemberCheckoutLeaveForCash.mockRejectedValueOnce(makeP2002Error());
    mockGetMemberCheckoutContext.mockResolvedValueOnce({
      operationalState: "AWAITING_PAYMENT",
      comanda: {
        id: "comanda-1",
        status: "OPEN",
        total: "65.00",
        paidTotal: "0.00",
        remainingTotal: "65.00",
      },
      payments: [],
    });

    const res = await POST(
      makePostRequest({ mode: "leave_for_cash", idempotencyKey: "k-3" }),
      { params: Promise.resolve({ id: "appt-1" }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.idempotent).toBe(true);
  });

  it("3. P2002 com estado ainda em andamento/inconclusivo (ACTIVE) retorna 409 recuperável, nunca 500", async () => {
    mockMemberCheckoutPayNow.mockRejectedValueOnce(makeP2002Error());
    mockGetMemberCheckoutContext.mockResolvedValueOnce({
      operationalState: "ACTIVE",
      comanda: {
        id: "comanda-1",
        status: "OPEN",
        total: "65.00",
        paidTotal: "0.00",
        remainingTotal: "65.00",
      },
      payments: [],
    });

    const res = await POST(
      makePostRequest({ mode: "pay_now", method: "PIX", idempotencyKey: "k-4" }),
      { params: Promise.resolve({ id: "appt-1" }) }
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("CHECKOUT_CONCURRENT_CONFLICT");
  });

  it("4. P2002 em tentativa cross-tenant não revela dados e preserva 404/403", async () => {
    mockMemberCheckoutPayNow.mockRejectedValueOnce(makeP2002Error());
    mockGetMemberCheckoutContext.mockRejectedValueOnce(
      new OperationalError("APPOINTMENT_NOT_FOUND", "Agendamento não encontrado.", 404)
    );

    const res = await POST(
      makePostRequest({ mode: "pay_now", method: "PIX", idempotencyKey: "k-ct" }),
      { params: Promise.resolve({ id: "appt-other-tenant" }) }
    );
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe("APPOINTMENT_NOT_FOUND");
  });

  it("5. erro inesperado não-P2002 continua retornando 500", async () => {
    mockMemberCheckoutPayNow.mockRejectedValueOnce(new Error("Unexpected DB error"));

    const res = await POST(
      makePostRequest({ mode: "pay_now", method: "PIX", idempotencyKey: "k-500" }),
      { params: Promise.resolve({ id: "appt-1" }) }
    );
    expect(res.status).toBe(500);
  });
});
