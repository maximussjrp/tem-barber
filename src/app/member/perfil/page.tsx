"use client";

import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { PushNotificationControl } from "@/components/push/PushNotificationControl";
import { Header } from "@/components/ui/Header";
import { PageShell } from "@/components/ui/AppShell";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Divider } from "@/components/ui/Divider";
import { Skeleton } from "@/components/ui/Skeleton";

interface MemberProfile {
  id: string;
  role: string;
  bio: string | null;
  ratingAvg: number;
  user: {
    id: string;
    name: string;
    email: string | null;
    phone: string;
    avatarUrl: string | null;
  };
  barbershop: {
    name: string;
    logoUrl: string | null;
  };
}

const ROLE_LABELS: Record<string, string> = {
  BARBER: "Barbeiro",
  MANAGER: "Gerente",
  OWNER: "Proprietário",
};

export default function PerfilPage() {
  const [profile, setProfile] = useState<MemberProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");

  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    previewUrlRef.current = previewUrl;
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    fetch("/api/member/perfil")
      .then((r) => r.json())
      .then((data: MemberProfile) => {
        setProfile(data);
        setName(data.user.name);
        setBio(data.bio ?? "");
        setAvatarUrl(data.user.avatarUrl);
      })
      .finally(() => setLoading(false));
  }, []);

  const handleAvatarSelected = (file: File) => {
    const validMimes = ["image/jpeg", "image/png", "image/webp"];
    if (!validMimes.includes(file.type)) {
      setError("Tipo de arquivo inválido. Use JPEG, PNG ou WebP.");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError("Imagem deve ter no máximo 5MB.");
      return;
    }

    // Revoga preview anterior se existente
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      setPreviewUrl(null);
    }

    // 1. Preview local imediato
    const objectUrl = URL.createObjectURL(file);
    previewUrlRef.current = objectUrl;
    setPreviewUrl(objectUrl);
    setError("");

    // 2. Upload em background
    runBackgroundUpload(file, objectUrl);
  };

  const runBackgroundUpload = async (file: File, objectUrl: string) => {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/member/avatar", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Erro no upload.");

      // Upload PASS: substitui preview pela URL persistida
      setAvatarUrl(data.url);
      if (previewUrlRef.current === objectUrl) {
        setPreviewUrl(null);
        previewUrlRef.current = null;
      }
      URL.revokeObjectURL(objectUrl);
    } catch (e: unknown) {
      // Upload FAIL: revoga preview, restaura avatar anterior, exibe erro
      if (previewUrlRef.current === objectUrl) {
        setPreviewUrl(null);
        previewUrlRef.current = null;
      }
      URL.revokeObjectURL(objectUrl);

      if (e instanceof Error) {
        setError(e.message);
      } else {
        setError("Erro ao enviar imagem.");
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleRemoveAvatar = async () => {
    setError("");
    try {
      const res = await fetch("/api/member/avatar", { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Erro ao remover foto.");
      }

      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
        setPreviewUrl(null);
      }

      setAvatarUrl(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Erro ao remover foto.");
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || name.trim().length < 2) {
      setError("Nome deve ter ao menos 2 caracteres.");
      return;
    }
    setSaving(true);
    setError("");
    setSuccess(false);
    try {
      const res = await fetch("/api/member/perfil", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), bio, avatarUrl }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error ?? "Erro ao salvar.");
      }
      const updated: MemberProfile = await res.json();
      setProfile(updated);
      setSuccess(true);
      setTimeout(() => setSuccess(false), 3000);
    } catch (e: unknown) {
      if (e instanceof Error) {
        setError(e.message);
      } else {
        setError("Erro ao salvar.");
      }
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPassword || newPassword.length < 8) {
      setPasswordError("A nova senha deve ter no mínimo 8 caracteres.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("As senhas não coincidem.");
      return;
    }
    setChangingPassword(true);
    setPasswordError("");
    setPasswordSuccess(false);
    try {
      const res = await fetch("/api/user/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Erro ao alterar senha.");
      }
      setPasswordSuccess(true);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setTimeout(() => setPasswordSuccess(false), 4000);
    } catch (err: unknown) {
      if (err instanceof Error) {
        setPasswordError(err.message);
      } else {
        setPasswordError("Erro ao alterar senha.");
      }
    } finally {
      setChangingPassword(false);
    }
  };

  if (loading) {
    return (
      <>
        <Header
          title="Meu Perfil"
          subtitle="Gerencie suas informações, foto e segurança da conta"
          showMenuButton={false}
        />
        <PageShell>
          <div className="mx-auto max-w-xl space-y-6">
            <Skeleton className="h-72 w-full rounded-[var(--radius-lg)]" />
            <Skeleton className="h-56 w-full rounded-[var(--radius-lg)]" />
          </div>
        </PageShell>
      </>
    );
  }

  const currentDisplayAvatar = previewUrl || avatarUrl;
  const roleLabel = ROLE_LABELS[profile?.role ?? ""] ?? profile?.role ?? "";

  return (
    <>
      <Header
        title="Meu Perfil"
        subtitle={
          profile?.barbershop?.name
            ? `${profile.barbershop.name}${roleLabel ? ` · ${roleLabel}` : ""}`
            : roleLabel || undefined
        }
        showMenuButton={false}
        actions={roleLabel ? <Badge variant="brand">{roleLabel}</Badge> : undefined}
      />

      <PageShell>
        <div className="mx-auto max-w-xl space-y-6">
          <Card className="p-5 sm:p-6">
            <form onSubmit={handleSave} className="space-y-6">
              {/* Avatar */}
              <div className="flex flex-col items-center gap-3">
                <div className="relative group">
                  <div className="relative flex h-24 w-24 items-center justify-center rounded-full border-2 border-border bg-surface-raised">
                    <Avatar src={currentDisplayAvatar} alt={name} size="2xl" fallbackText={name} />
                    {uploading && (
                      <div className="absolute inset-0 z-10 flex items-center justify-center rounded-full bg-background/75">
                        <span className="text-xs font-bold text-text-primary">...</span>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                    aria-label="Alterar foto"
                    title="Alterar foto"
                    className="absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full bg-brand text-brand-foreground shadow-sm transition-colors hover:bg-brand-hover disabled:opacity-50"
                  >
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                  </button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  title="Selecionar foto de perfil"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleAvatarSelected(file);
                  }}
                />
                {Boolean(avatarUrl || previewUrl) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleRemoveAvatar}
                    disabled={uploading}
                    className="text-text-muted hover:text-danger"
                  >
                    Remover foto
                  </Button>
                )}
              </div>

              <Divider />

              {/* Name */}
              <Input
                label="Nome completo"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Seu nome"
                title="Nome completo"
              />

              {/* Bio */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium uppercase tracking-wider text-text-secondary">
                  Bio / Apresentação
                </label>
                <textarea
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  rows={4}
                  placeholder="Conte um pouco sobre você, sua experiência e especialidades..."
                  title="Bio / Apresentação"
                  className="w-full resize-none rounded-[var(--radius-md)] border border-border bg-surface-raised px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-muted transition-colors focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                />
                <p className="text-xs text-text-muted">{bio.length}/300 caracteres</p>
              </div>

              {/* Read-only info */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  label="Telefone"
                  type="text"
                  value={profile?.user.phone ?? ""}
                  readOnly
                  title="Telefone"
                  className="cursor-not-allowed opacity-75"
                />
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium uppercase tracking-wider text-text-secondary">
                    Nota média
                  </label>
                  <div className="flex h-[42px] items-center gap-1.5 rounded-[var(--radius-md)] border border-border-subtle bg-surface-raised/60 px-3.5">
                    <span className="font-semibold text-brand">
                      {profile?.ratingAvg?.toFixed(1) ?? "—"}
                    </span>
                    <svg className="h-4 w-4 text-brand" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                      <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                    </svg>
                  </div>
                </div>
              </div>

              {/* Feedback */}
              {error && (
                <div
                  role="alert"
                  className="rounded-[var(--radius-md)] border border-danger/30 bg-danger-subtle px-4 py-3 text-sm text-danger"
                >
                  {error}
                </div>
              )}
              {success && (
                <div
                  role="status"
                  className="rounded-[var(--radius-md)] border border-success/30 bg-success-subtle px-4 py-3 text-sm text-success"
                >
                  Perfil atualizado com sucesso!
                </div>
              )}

              {/* Submit */}
              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={saving || uploading}
                isLoading={saving}
                className="w-full"
              >
                {saving ? "Salvando..." : "Salvar alterações"}
              </Button>
            </form>
          </Card>

          {/* Alterar Senha */}
          <Card className="p-5 sm:p-6">
            <h2 className="font-serif text-base font-semibold text-text-primary mb-4">
              Segurança e Senha
            </h2>
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <Input
                label="Senha atual"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Digite sua senha atual"
              />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  label="Nova senha (mínimo 8 dígitos)"
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Mínimo 8 caracteres"
                />
                <Input
                  label="Confirmar nova senha"
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repita a nova senha"
                />
              </div>

              {passwordError && (
                <div
                  role="alert"
                  className="rounded-[var(--radius-md)] border border-danger/30 bg-danger-subtle px-4 py-3 text-sm text-danger"
                >
                  {passwordError}
                </div>
              )}
              {passwordSuccess && (
                <div
                  role="status"
                  className="rounded-[var(--radius-md)] border border-success/30 bg-success-subtle px-4 py-3 text-sm text-success"
                >
                  Senha alterada com sucesso!
                </div>
              )}

              <Button
                type="submit"
                variant="secondary"
                disabled={changingPassword}
                isLoading={changingPassword}
                className="w-full sm:w-auto"
              >
                {changingPassword ? "Alterando..." : "Atualizar senha"}
              </Button>
            </form>
          </Card>

          <Card className="p-5 sm:p-6">
            <h2 className="font-serif text-base font-semibold text-text-primary mb-4">
              Notificações
            </h2>
            <PushNotificationControl />
          </Card>
        </div>
      </PageShell>
    </>
  );
}
