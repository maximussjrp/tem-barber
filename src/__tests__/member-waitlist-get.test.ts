import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const {
  mockGetServerSession,
  mockResolveSingleActiveMembership,
  mockGetTenantSubscription,
  mockIsSubscriptionActive,
  mockIsPlatformAdmin,
  mockGetAdminSession,
  mockPrisma,
} = vi.hoisted(() => ({
  mockGetServerSession: vi.fn(),
  mockResolveSingleActiveMembership: vi.fn(),
  mockGetTenantSubscription: vi.fn(),
  mockIsSubscriptionActive: vi.fn(),
  mockIsPlatformAdmin: vi.fn(),
  mockGetAdminSession: vi.fn(),
  mockPrisma: {
    onlineWaitlistSession: {
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    onlineWaitlistEntry: {
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  },
}));

vi.mock("next-auth", () => ({
  getServerSession: mockGetServerSession,
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

vi.mock("@/lib/tenant-context", () => ({
  resolveSingleActiveMembership: mockResolveSingleActiveMembership,
}));

vi.mock("@/lib/subscription-utils", () => ({
  getTenantSubscription: mockGetTenantSubscription,
  isSubscriptionActive: mockIsSubscriptionActive,
  isPlatformAdmin: mockIsPlatformAdmin,
}));

vi.mock("@/lib/api-auth", () => ({
  getAdminSession: mockGetAdminSession,
}));

vi.mock("@/lib/prisma", () => ({
  default: mockPrisma,
}));

import { GET as memberWaitlistGET } from "@/app/api/member/waitlist/route";
import { GET as adminWaitlistGET } from "@/app/api/admin/waitlist/route";

describe("G3.2 - GET /api/member/waitlist (Security, RBAC & Contract)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsPlatformAdmin.mockReturnValue(false);
    mockIsSubscriptionActive.mockReturnValue(true);
    mockGetTenantSubscription.mockResolvedValue({ status: "ACTIVE" });
    mockGetAdminSession.mockResolvedValue({ error: null, data: null });
    mockResolveSingleActiveMembership.mockResolvedValue({
      status: "SINGLE",
      membership: {
        id: "member-a",
        barbershopId: "shop-a",
        role: "BARBER",
        isActive: true,
      },
    });
    mockGetServerSession.mockResolvedValue({
      user: { id: "user-barber-a", role: "BARBER", email: "barber@shopa.test" },
    });
    mockPrisma.onlineWaitlistSession.findFirst.mockResolvedValue(null);
  });

  it("TC01 - usuário não autenticado recebe 401", async () => {
    mockGetServerSession.mockResolvedValueOnce(null);
    const res = await memberWaitlistGET();
    expect(res.status).toBe(401);
  });

  it("TC02 - BARBER autorizado recebe 200", async () => {
    const res = await memberWaitlistGET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store, private");
  });

  it("TC03 - usuário sem membership recebe 403", async () => {
    mockResolveSingleActiveMembership.mockResolvedValueOnce({
      status: "NONE",
      membership: null,
    });
    const res = await memberWaitlistGET();
    expect(res.status).toBe(403);
  });

  it("TC04 - membership inativa (não resolvida como ativa) recebe 403", async () => {
    mockResolveSingleActiveMembership.mockResolvedValueOnce({
      status: "NONE",
      membership: null,
    });
    const res = await memberWaitlistGET();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("Sem barbearia vinculada.");
  });

  it("TC05 - assinatura suspensa recebe 403 SUBSCRIPTION_SUSPENDED", async () => {
    mockIsSubscriptionActive.mockReturnValueOnce(false);
    const res = await memberWaitlistGET();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("SUBSCRIPTION_SUSPENDED");
  });

  it("TC06 - papel não autorizado recebe 403", async () => {
    mockGetServerSession.mockResolvedValueOnce({
      user: { id: "user-customer", role: "USER", email: "cust@shopa.test" },
    });
    const res = await memberWaitlistGET();
    expect(res.status).toBe(403);
  });

  it("TC07 - múltiplas memberships retorna 409 TENANT_SELECTION_REQUIRED", async () => {
    mockResolveSingleActiveMembership.mockResolvedValueOnce({
      status: "MULTIPLE",
      membership: null,
    });
    const res = await memberWaitlistGET();
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("TENANT_SELECTION_REQUIRED");
  });

  it("TC08 - Tenant A nunca recebe registros do Tenant B (where.barbershopId travado na sessão)", async () => {
    await memberWaitlistGET();
    expect(mockPrisma.onlineWaitlistSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { barbershopId: "shop-a" },
      })
    );
  });

  it("TC09 - tentativa de manipular barbershopId via query/header é ignorada", async () => {
    const req = new NextRequest("http://localhost:3000/api/member/waitlist?barbershopId=shop-b", {
      headers: { "x-barbershop-id": "shop-b", "x-tenant-id": "shop-b" },
    });
    const res = await memberWaitlistGET(req);
    expect(res.status).toBe(200);
    expect(mockPrisma.onlineWaitlistSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { barbershopId: "shop-a" },
      })
    );
  });

  it("TC10 - tentativa de manipular memberId é ignorada", async () => {
    const req = new NextRequest("http://localhost:3000/api/member/waitlist?memberId=member-b&barbershopId=shop-b", {
      headers: { "x-member-id": "member-b", "x-barbershop-id": "shop-b" },
    });
    const res = await memberWaitlistGET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.currentMemberId).toBe("member-a");
    expect(mockPrisma.onlineWaitlistSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { barbershopId: "shop-a" },
      })
    );
  });

  it("TC11 - telefone retornado sempre mascarado", async () => {
    mockPrisma.onlineWaitlistSession.findFirst.mockResolvedValueOnce({
      id: "sess-1",
      status: "OPEN",
      entries: [
        {
          id: "ent-1",
          customerName: "João Silva",
          customerPhone: "11987654321",
          queueNumber: 1,
          status: "WAITING",
          createdAt: new Date("2026-12-03T12:00:00.000Z"),
          calledByMemberId: null,
          service: { name: "Corte" },
          preferredMember: { user: { name: "Barbeiro A" } },
        },
      ],
    });
    const res = await memberWaitlistGET();
    const body = await res.json();
    expect(body.session.entries[0].maskedPhone).toBe("****-4321");
    expect(JSON.stringify(body)).not.toContain("11987654321");
  });

  it("TC12 - ausência de campos administrativos sensíveis na resposta", async () => {
    mockPrisma.onlineWaitlistSession.findFirst.mockResolvedValueOnce({
      id: "sess-1",
      status: "OPEN",
      entries: [
        {
          id: "ent-1",
          customerName: "João Silva",
          customerPhone: "11987654321",
          queueNumber: 1,
          status: "WAITING",
          createdAt: new Date("2026-12-03T12:00:00.000Z"),
          calledByMemberId: null,
          service: { name: "Corte" },
          preferredMember: null,
        },
      ],
    });
    const res = await memberWaitlistGET();
    const body = await res.json();
    const entry = body.session.entries[0];
    expect(Object.keys(entry).sort()).toEqual([
      "calledByMemberId",
      "currentPosition",
      "customerName",
      "id",
      "joinedAt",
      "maskedPhone",
      "preferredMemberName",
      "queueNumber",
      "serviceName",
      "status",
    ]);
    expect(body.barbershop).toBeUndefined();
    expect(body.members).toBeUndefined();
    expect(body.publicUrl).toBeUndefined();
  });

  it("TC13 - fila inexistente retorna estado vazio válido (200, session null, summary zerado)", async () => {
    mockPrisma.onlineWaitlistSession.findFirst.mockResolvedValueOnce(null);
    const res = await memberWaitlistGET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      currentMemberId: "member-a",
      session: null,
      summary: { total: 0, waiting: 0 },
    });
  });

  it("TC14 - ordenação e currentPosition consistentes", async () => {
    mockPrisma.onlineWaitlistSession.findFirst.mockResolvedValueOnce({
      id: "sess-1",
      status: "OPEN",
      entries: [
        {
          id: "ent-called",
          customerName: "Carlos",
          customerPhone: "11911112222",
          queueNumber: 1,
          status: "CALLED",
          createdAt: new Date("2026-12-03T11:50:00.000Z"),
          calledByMemberId: "member-a",
          service: null,
          preferredMember: null,
        },
        {
          id: "ent-w1",
          customerName: "Ana",
          customerPhone: "11933334444",
          queueNumber: 2,
          status: "WAITING",
          createdAt: new Date("2026-12-03T11:55:00.000Z"),
          calledByMemberId: null,
          service: { name: "Barba" },
          preferredMember: null,
        },
        {
          id: "ent-w2",
          customerName: "Bruno",
          customerPhone: "11955556666",
          queueNumber: 3,
          status: "WAITING",
          createdAt: new Date("2026-12-03T12:00:00.000Z"),
          calledByMemberId: null,
          service: { name: "Corte" },
          preferredMember: null,
        },
      ],
    });
    const res = await memberWaitlistGET();
    const body = await res.json();
    expect(body.session.entries.map((e: { id: string; currentPosition: number | null }) => [e.id, e.currentPosition])).toEqual([
      ["ent-called", null],
      ["ent-w1", 1],
      ["ent-w2", 2],
    ]);
    expect(body.summary).toEqual({ total: 3, waiting: 2 });
  });

  it("TC15 - currentMemberId corresponde à sessão autenticada", async () => {
    const res = await memberWaitlistGET();
    const body = await res.json();
    expect(body.currentMemberId).toBe("member-a");
  });

  it("TC16 - falha do banco retorna 500 e não retorna falso sucesso", async () => {
    mockPrisma.onlineWaitlistSession.findFirst.mockRejectedValueOnce(new Error("DB connection lost"));
    const res = await memberWaitlistGET();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.session).toBeUndefined();
  });

  it("TC17 - API administrativa /api/admin/waitlist permanece inacessível (403) ao BARBER", async () => {
    const req = new NextRequest("http://localhost:3000/api/admin/waitlist");
    const res = await adminWaitlistGET(req);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("Acesso negado.");
  });

  it("TC18 - GET não modifica registros da fila", async () => {
    await memberWaitlistGET();
    expect(mockPrisma.onlineWaitlistSession.create).not.toHaveBeenCalled();
    expect(mockPrisma.onlineWaitlistSession.update).not.toHaveBeenCalled();
    expect(mockPrisma.onlineWaitlistSession.delete).not.toHaveBeenCalled();
    expect(mockPrisma.onlineWaitlistEntry.create).not.toHaveBeenCalled();
    expect(mockPrisma.onlineWaitlistEntry.update).not.toHaveBeenCalled();
    expect(mockPrisma.onlineWaitlistEntry.delete).not.toHaveBeenCalled();
  });
});
