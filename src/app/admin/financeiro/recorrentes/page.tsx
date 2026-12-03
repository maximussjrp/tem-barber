"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import {
  CategoryNode,
  ClientFinancialRoutine,
  deactivateRoutineClient,
  fetchCategoriesTreeClient,
  fetchRoutinesListClient,
  findCategoryByCode,
  findCategoryById,
  PRESET_CATEGORY_CODES,
  reactivateRoutineClient,
  RECURRING_EXPENSE_PRESETS,
  RecurringExpensePreset,
} from "@/lib/financial/routines-client";
import { RecurringExpenseCard } from "@/components/admin/financial/RecurringExpenseCard";
import { RoutineConfigModal } from "@/components/admin/financial/RoutineConfigModal";
import { FinancialNav } from "@/components/admin/financial/FinancialNav";

function formatCurrency(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === "") return "R$ 0,00";
  const num = typeof val === "number" ? val : parseFloat(String(val));
  if (isNaN(num)) return "R$ 0,00";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(num);
}

function formatDate(dateStr?: string | null): string {
  if (!dateStr) return "";
  const parts = dateStr.split("-");
  if (parts.length < 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export default function ContasRecorrentesPage() {
  const [categories, setCategories] = useState<CategoryNode[]>([]);
  const [routines, setRoutines] = useState<ClientFinancialRoutine[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const [refreshCount, setRefreshCount] = useState(0);

  const loadControllerRef = useRef<AbortController | null>(null);
  const routineActionLocksRef = useRef(new Set<string>());

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [activePreset, setActivePreset] = useState<RecurringExpensePreset | null>(null);
  const [routineToEdit, setRoutineToEdit] = useState<ClientFinancialRoutine | null>(null);

  const reloadData = useCallback(() => {
    loadControllerRef.current?.abort();
    setIsLoading(true);
    setErrorStatus(null);
    setErrorMessage(null);
    setRefreshCount((c) => c + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadControllerRef.current = controller;

    async function load() {
      try {
        const [categoriesTree, routinesList] = await Promise.all([
          fetchCategoriesTreeClient(controller.signal),
          fetchRoutinesListClient(controller.signal),
        ]);

        if (controller.signal.aborted) return;

        setCategories(categoriesTree);
        setRoutines(routinesList);
        setErrorStatus(null);
        setErrorMessage(null);
      } catch (err: unknown) {
        if (controller.signal.aborted) return;

        if (typeof err === "object" && err !== null && "status" in err) {
          const apiErr = err as { status: number; message: string };
          setErrorStatus(apiErr.status);
          setErrorMessage(apiErr.message);
        } else if (err instanceof Error) {
          setErrorMessage(err.message);
        } else {
          setErrorMessage("Erro ao carregar dados de contas recorrentes.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }

    load();

    return () => {
      if (loadControllerRef.current === controller) {
        loadControllerRef.current = null;
      }
      controller.abort();
    };
  }, [refreshCount]);

  const handleOpenCreate = (preset: RecurringExpensePreset) => {
    setActivePreset(preset);
    setRoutineToEdit(null);
    setIsModalOpen(true);
  };

  const handleOpenCustomCreate = () => {
    setActivePreset(null);
    setRoutineToEdit(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (preset: RecurringExpensePreset | null, routine: ClientFinancialRoutine) => {
    setActivePreset(preset);
    setRoutineToEdit(routine);
    setIsModalOpen(true);
  };

  const handleDeactivate = async (routine: ClientFinancialRoutine) => {
    if (routineActionLocksRef.current.has(routine.id)) return;

    if (!window.confirm(`Deseja realmente desativar a rotina "${routine.title}"?`)) {
      return;
    }

    try {
      routineActionLocksRef.current.add(routine.id);
      await deactivateRoutineClient(routine.id);
      reloadData();
    } catch (err: unknown) {
      if (err instanceof Error) {
        alert(err.message);
      } else {
        alert("Erro ao desativar rotina.");
      }
    } finally {
      routineActionLocksRef.current.delete(routine.id);
    }
  };

  const handleReactivate = async (routine: ClientFinancialRoutine) => {
    if (routineActionLocksRef.current.has(routine.id)) return;

    try {
      routineActionLocksRef.current.add(routine.id);
      await reactivateRoutineClient(routine.id);
      setInfoMessage("Reativar não cria automaticamente meses anteriores.");
      setTimeout(() => setInfoMessage(null), 5000);
      reloadData();
    } catch (err: unknown) {
      if (err instanceof Error) {
        alert(err.message);
      } else {
        alert("Erro ao reativar rotina.");
      }
    } finally {
      routineActionLocksRef.current.delete(routine.id);
    }
  };

  // Partition PAYABLE routines cleanly without duplication:
  // - Preset routines go into routinesByCategoryCode (matching the 6 preset cards)
  // - All other PAYABLE routines (custom categories or unresolved/inactive categories) go into customRoutines
  // - RECEIVABLE routines are never shown as expenses
  const { routinesByCategoryCode, customRoutines } = useMemo(() => {
    const map = new Map<string, ClientFinancialRoutine[]>();
    const others: ClientFinancialRoutine[] = [];

    for (const routine of routines) {
      if (routine.kind !== "PAYABLE") continue;

      const catalogCat = findCategoryById(categories, routine.categoryId);
      const code = routine.category?.code ?? catalogCat?.code;

      if (code && PRESET_CATEGORY_CODES.has(code)) {
        const list = map.get(code) || [];
        list.push(routine);
        map.set(code, list);
      } else {
        others.push(routine);
      }
    }

    return { routinesByCategoryCode: map, customRoutines: others };
  }, [routines, categories]);

  const activeCategoryForModal = useMemo(() => {
    if (!activePreset) return null;
    return findCategoryByCode(categories, activePreset.code);
  }, [categories, activePreset]);

  const canShowPrimaryAction = !isLoading && errorStatus !== 403 && !errorMessage;

  return (
    <div className="space-y-6">
      {/* Module Navigation */}
      <FinancialNav />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Contas Recorrentes
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Configure contas que se repetem todo mês. O Tem Barber cria os títulos financeiros a partir dessas configurações.
          </p>
        </div>

        {canShowPrimaryAction && (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={handleOpenCustomCreate}
            className="w-full sm:w-auto shrink-0 font-semibold"
          >
            + Nova conta recorrente
          </Button>
        )}
      </div>

      {infoMessage && (
        <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 text-xs flex items-center justify-between">
          <span>{infoMessage}</span>
          <button
            type="button"
            onClick={() => setInfoMessage(null)}
            className="text-xs font-semibold underline ml-2"
          >
            OK
          </button>
        </div>
      )}

      {/* Loading State */}
      {isLoading ? (
        <div className="p-12 text-center text-xs text-[var(--text-muted)] border border-[var(--border-subtle)] rounded-xl bg-[var(--surface)]">
          Carregando contas recorrentes...
        </div>
      ) : errorStatus === 403 ? (
        <div className="p-8 text-center border border-red-500/30 bg-red-500/10 rounded-xl space-y-2">
          <h2 className="text-lg font-bold text-red-400">Acesso Negado</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Você não possui permissão para acessar as configurações de contas recorrentes.
          </p>
        </div>
      ) : errorMessage ? (
        <div className="p-8 text-center border border-red-500/30 bg-red-500/10 rounded-xl space-y-4">
          <p className="text-xs text-red-400">{errorMessage}</p>
          <button
            type="button"
            onClick={reloadData}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 text-black hover:bg-amber-400 transition-colors"
          >
            Tentar Novamente
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Grid of 6 Presets */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {RECURRING_EXPENSE_PRESETS.map((preset) => {
              const category = findCategoryByCode(categories, preset.code);
              const presetRoutines = routinesByCategoryCode.get(preset.code) || [];

              return (
                <RecurringExpenseCard
                  key={preset.code}
                  preset={preset}
                  category={category}
                  categories={categories}
                  routines={presetRoutines}
                  onConfigureNew={() => handleOpenCreate(preset)}
                  onEditRoutine={(r) => handleOpenEdit(preset, r)}
                  onDeactivateRoutine={handleDeactivate}
                  onReactivateRoutine={handleReactivate}
                />
              );
            })}
          </div>

          {/* Custom / Other Recurring Accounts */}
          <section className="space-y-4" aria-labelledby="custom-routines-heading">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2
                  id="custom-routines-heading"
                  className="text-lg font-bold text-[var(--text-primary)]"
                >
                  Outras contas recorrentes
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Despesas recorrentes personalizadas vinculadas a outras categorias do seu plano de contas.
                </p>
              </div>
              <span className="text-xs text-[var(--text-muted)] font-medium">
                {customRoutines.length === 0
                  ? "Nenhuma conta personalizada"
                  : customRoutines.length === 1
                    ? "1 conta cadastrada"
                    : `${customRoutines.length} contas cadastradas`}
              </span>
            </div>

            {customRoutines.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface)] p-6 text-center space-y-2">
                <p className="text-xs text-[var(--text-muted)]">
                  Você ainda não cadastrou outras contas recorrentes além das sugestões principais.
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Use o botão <strong className="text-[var(--text-primary)]">+ Nova conta recorrente</strong> acima para cadastrar internet, segurança, manutenção ou qualquer outra despesa.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {customRoutines.map((routine) => {
                  const catalogCat = findCategoryById(categories, routine.categoryId);
                  const categoryInfo = catalogCat ?? routine.category ?? null;
                  const isCategoryMissingOrInactive = !catalogCat || !catalogCat.isActive;
                  const startDisplay = routine.startDateCivil || routine.startDate;
                  const endDisplay =
                    routine.endDateCivil !== undefined ? routine.endDateCivil : routine.endDate;

                  return (
                    <div
                      key={routine.id}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 space-y-3 flex flex-col justify-between"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-bold text-[var(--text-primary)] break-words">
                            {routine.title}
                          </h3>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-500 border border-amber-500/20 font-medium">
                              {routine.amountMode === "FIXED" ? "FIXA" : "VARIÁVEL"}
                            </span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-medium border ${
                                routine.isActive
                                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                                  : "bg-zinc-500/10 text-zinc-400 border-zinc-500/20"
                              }`}
                            >
                              {routine.isActive ? "Ativa" : "Inativa"}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {categoryInfo ? (
                            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[var(--surface-raised)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                              {categoryInfo.code} — {categoryInfo.name}
                            </span>
                          ) : (
                            <span className="text-[11px] px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20">
                              Categoria não localizada
                            </span>
                          )}
                          {isCategoryMissingOrInactive && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-500/10 text-red-400 border border-red-500/20 font-medium">
                              Categoria ausente ou inativa
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-between text-xs text-[var(--text-secondary)] pt-1">
                          <span className="font-semibold text-[var(--text-primary)]">
                            {formatCurrency(routine.baseAmount)}
                          </span>
                          <span>Dia {routine.dueDay}</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] pt-2 border-t border-[var(--border-subtle)] gap-2">
                        <span>
                          Início: {formatDate(startDisplay)}
                          {endDisplay ? ` | Fim: ${formatDate(endDisplay)}` : ""}
                        </span>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(null, routine)}
                            className="text-amber-500 hover:underline font-medium"
                          >
                            Editar
                          </button>
                          {routine.isActive ? (
                            <button
                              type="button"
                              onClick={() => handleDeactivate(routine)}
                              className="text-red-400 hover:underline font-medium"
                            >
                              Desativar
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleReactivate(routine)}
                              className="text-emerald-400 hover:underline font-medium"
                            >
                              Reativar
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Modal */}
      {isModalOpen && (
        <RoutineConfigModal
          key={`${activePreset?.code ?? "custom"}-${routineToEdit?.id || "new"}`}
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          preset={activePreset}
          category={activeCategoryForModal}
          categories={categories}
          routineToEdit={routineToEdit}
          onSuccess={reloadData}
        />
      )}
    </div>
  );
}
