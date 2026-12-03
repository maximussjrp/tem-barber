"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { cleanupCurrentPushSubscriptionBeforeLogout } from "@/lib/push/logout-cleanup";
import { useState, type ReactNode } from "react";
import { Sheet } from "@/components/ui/Sheet";
import { IconButton } from "@/components/ui/IconButton";
import { Avatar } from "@/components/ui/Avatar";

interface MemberNavProps {
  barbershopName: string;
  barbershopLogo?: string | null;
  subtitle?: string | null;
  memberName: string;
  avatarUrl?: string | null;
  role: string;
}

const ROLE_LABELS: Record<string, string> = {
  BARBER: "Barbeiro",
  MANAGER: "Gerente",
  OWNER: "Proprietário",
  RECEPTIONIST: "Recepcionista",
};

interface NavItem {
  label: string;
  href: string;
  icon: ReactNode;
}

const navItems: NavItem[] = [
  {
    label: "Minha Agenda",
    href: "/member/agenda",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <line x1="16" y1="2" x2="16" y2="6" />
        <line x1="8" y1="2" x2="8" y2="6" />
        <line x1="3" y1="10" x2="21" y2="10" />
      </svg>
    ),
  },
  {
    label: "Fila de Espera",
    href: "/member/fila",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  {
    label: "Comissões",
    href: "/member/comissoes",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <line x1="12" y1="1" x2="12" y2="23" />
        <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
      </svg>
    ),
  },
  {
    label: "Meu Perfil",
    href: "/member/perfil",
    icon: (
      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </svg>
    ),
  },
];

function getInitials(name: string): string {
  if (!name) return "";
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = words.map((w) => w[0]).join("").toUpperCase();
  return initials.slice(0, 3);
}

export function MemberNav({
  barbershopName,
  barbershopLogo,
  subtitle,
  memberName,
  avatarUrl,
  role,
}: MemberNavProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [prevLogo, setPrevLogo] = useState(barbershopLogo);
  const [imageError, setImageError] = useState(false);

  if (barbershopLogo !== prevLogo) {
    setPrevLogo(barbershopLogo);
    setImageError(false);
  }

  const showFallback = !barbershopLogo || imageError;
  const initials = getInitials(barbershopName);

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-surface border-r border-border-subtle">
      {/* Brand */}
      <div className="px-5 py-5 border-b border-border-subtle">
        <div className="flex items-center gap-3">
          {!showFallback ? (
            <img
              src={barbershopLogo!}
              alt={barbershopName}
              onError={() => setImageError(true)}
              className="w-9 h-9 rounded-xl object-contain p-0.5 bg-surface-raised shrink-0 border border-border-subtle"
            />
          ) : (
            <div className="w-9 h-9 rounded-xl bg-surface-raised border border-border-subtle flex items-center justify-center shrink-0 shadow-sm">
              <span className="font-serif font-bold text-text-primary text-sm">
                {initials}
              </span>
            </div>
          )}
          <div className="min-w-0">
            <p className="font-serif text-sm font-bold text-text-primary tracking-wide leading-tight truncate">
              {barbershopName}
            </p>
            <p className="text-[11px] text-text-muted mt-0.5 truncate">
              {subtitle || "Painel Profissional"}
            </p>
          </div>
        </div>
      </div>

      {/* Member identity */}
      <div className="px-5 py-4 border-b border-border-subtle flex items-center gap-3">
        <Avatar src={avatarUrl} alt={memberName} size="md" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-text-primary truncate">{memberName}</p>
          <p className="text-xs text-text-secondary">{ROLE_LABELS[role] ?? role}</p>
        </div>
      </div>

      {/* Navigation */}
      <nav aria-label="Navegação profissional" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const isActive = pathname.startsWith(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center gap-3 px-3 py-2.5 min-h-[44px] rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                isActive
                  ? "bg-brand-subtle text-brand font-semibold border border-brand/20"
                  : "text-text-secondary hover:bg-surface-hover hover:text-text-primary"
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="px-3 py-4 border-t border-border-subtle space-y-1">
        {(role === "OWNER" || role === "MANAGER" || role === "RECEPTIONIST") && (
          <Link
            href={role === "RECEPTIONIST" ? "/admin/agendamentos" : "/admin/dashboard"}
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-3 px-3 py-2.5 min-h-[44px] rounded-lg text-sm text-text-secondary hover:bg-surface-hover hover:text-text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            <span>Painel Admin</span>
          </Link>
        )}
        <button
          type="button"
          onClick={async () => {
            await cleanupCurrentPushSubscriptionBeforeLogout();
            signOut({ callbackUrl: "/login" });
          }}
          className="w-full flex items-center gap-3 px-3 py-2.5 min-h-[44px] rounded-lg text-sm text-text-secondary hover:bg-danger-subtle hover:text-danger transition-colors mb-3 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
          </svg>
          <span>Sair</span>
        </button>
        <div className="text-center pb-1">
          <p className="text-[9px] text-text-muted uppercase tracking-widest font-semibold">
            Powered by <span className="text-text-secondary">Tem Barber</span>
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile top bar */}
      <div className="lg:hidden fixed top-0 left-0 right-0 z-40 flex items-center justify-between px-4 py-3 bg-surface/95 backdrop-blur-md border-b border-border-subtle">
        <div className="flex items-center gap-2.5 min-w-0 pr-4">
          {!showFallback ? (
            <img
              src={barbershopLogo!}
              alt={barbershopName}
              onError={() => setImageError(true)}
              className="w-8 h-8 rounded-lg object-contain p-0.5 bg-surface-raised shrink-0 border border-border-subtle"
            />
          ) : (
            <div className="w-8 h-8 rounded-lg bg-surface-raised border border-border-subtle flex items-center justify-center shrink-0 shadow-sm">
              <span className="font-serif font-bold text-text-primary text-xs">
                {initials}
              </span>
            </div>
          )}
          <p className="font-serif text-sm font-bold text-text-primary tracking-wide truncate">
            {barbershopName}
          </p>
        </div>
        <IconButton
          variant="ghost"
          onClick={() => setMobileOpen(true)}
          className="text-text-secondary"
          icon={
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          }
          aria-label="Abrir menu"
        />
      </div>

      {/* Mobile drawer using Sheet component */}
      <Sheet
        isOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
        side="left"
        title="Menu profissional"
        description="Acesso à agenda, fila, comissões e perfil"
      >
        {renderSidebarContent()}
      </Sheet>

      {/* Desktop fixed sidebar */}
      <aside className="hidden lg:flex fixed top-0 left-0 h-full w-64 flex-col bg-surface border-r border-border-subtle z-30">
        {renderSidebarContent()}
      </aside>
    </>
  );
}
