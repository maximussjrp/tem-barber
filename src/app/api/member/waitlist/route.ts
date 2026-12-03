import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getMemberSession } from "@/lib/member-api-auth";
import { canViewWaitlist } from "@/lib/waitlist/permissions";

function maskPhone(phone: string | null | undefined): string {
  const digits = phone?.replace(/\D/g, "") ?? "";
  if (digits.length < 4) return "****";
  return `****-${digits.slice(-4)}`;
}

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, private",
};

/**
 * GET /api/member/waitlist
 * Read-only waitlist view for authenticated barbershop members.
 * Tenant (barbershopId) and memberId are derived exclusively from the session.
 */
export async function GET(_request?: NextRequest) {
  void _request;
  const { error, data } = await getMemberSession();
  if (error) return error;

  if (!data?.barbershopId || !data?.memberId) {
    return NextResponse.json(
      { error: "Sem barbearia vinculada." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const { barbershopId, memberId, role } = data;

  if (!canViewWaitlist(role)) {
    return NextResponse.json(
      { error: "FORBIDDEN" },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const session = await prisma.onlineWaitlistSession.findFirst({
      where: { barbershopId },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      select: {
        id: true,
        status: true,
        entries: {
          orderBy: [{ positionWeight: "asc" }, { createdAt: "asc" }],
          select: {
            id: true,
            customerName: true,
            customerPhone: true,
            queueNumber: true,
            status: true,
            createdAt: true,
            calledByMemberId: true,
            service: { select: { name: true } },
            preferredMember: { select: { user: { select: { name: true } } } },
          },
        },
      },
    });

    if (!session) {
      return NextResponse.json(
        {
          currentMemberId: memberId,
          session: null,
          summary: {
            total: 0,
            waiting: 0,
          },
        },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }

    let waitingPosition = 0;
    const entries = session.entries.map((entry) => {
      const currentPosition = entry.status === "WAITING" ? ++waitingPosition : null;

      return {
        id: entry.id,
        customerName: entry.customerName,
        maskedPhone: maskPhone(entry.customerPhone),
        serviceName: entry.service?.name ?? null,
        preferredMemberName: entry.preferredMember?.user?.name ?? null,
        queueNumber: entry.queueNumber,
        currentPosition,
        status: entry.status,
        joinedAt: entry.createdAt.toISOString(),
        calledByMemberId: entry.calledByMemberId ?? null,
      };
    });

    const summary = {
      total: entries.length,
      waiting: entries.filter((e) => e.status === "WAITING").length,
    };

    return NextResponse.json(
      {
        currentMemberId: memberId,
        session: {
          id: session.id,
          status: session.status,
          entries,
        },
        summary,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    console.error("[GET /api/member/waitlist]", err);
    return NextResponse.json(
      { error: "Erro ao carregar fila de espera." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
