"use client";

import React, { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Dialog } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import {
  CategoryNode,
  ClientFinancialRoutine,
  createRoutineClient,
  endDateToMonth,
  findCategoryById,
  getCurrentCivilMonth,
  getPayableLeafCategories,
  monthToEndDate,
  monthToStartDate,
  RecurringExpensePreset,
  startDateToMonth,
  updateRoutineClient,
} from "@/lib/financial/routines-client";

export interface RoutineConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  preset?: RecurringExpensePreset | null;
  category?: CategoryNode | null;
  categories?: CategoryNode[];
  routineToEdit?: ClientFinancialRoutine | null;
  onSuccess: () => void;
}

export function RoutineConfigModal({
  isOpen,
  onClose,
  preset = null,
  category = null,
  categories = [],
  routineToEdit,
  onSuccess,
}: RoutineConfigModalProps) {
  const isEditing = Boolean(routineToEdit);
  const isCustomCreate = !isEditing && !preset;
  const submitLockRef = useRef(false);

  const payableCategories = useMemo(
    () => getPayableLeafCategories(categories),
    [categories]
  );

  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(() => {
    if (routineToEdit) return routineToEdit.categoryId;
    if (category?.id) return category.id;
    return "";
  });

  const [title, setTitle] = useState(() => {
    if (routineToEdit) return routineToEdit.title;
    return preset ? preset.name : "";
  });

  const [amountMode, setAmountMode] = useState<"FIXED" | "VARIABLE">(() => {
    if (routineToEdit) return routineToEdit.amountMode;
    return preset ? preset.suggestedAmountMode : "FIXED";
  });

  const [baseAmount, setBaseAmount] = useState(() =>
    routineToEdit?.baseAmount ? String(routineToEdit.baseAmount) : ""
  );
  const [dueDay, setDueDay] = useState(() => (routineToEdit ? routineToEdit.dueDay : 10));
  const [startMonth, setStartMonth] = useState(() => {
    if (routineToEdit) {
      const src = routineToEdit.startDateCivil || routineToEdit.startDate;
      return startDateToMonth(src) || getCurrentCivilMonth();
    }
    return getCurrentCivilMonth();
  });
  const [endMonth, setEndMonth] = useState(() => {
    if (routineToEdit) {
      const src = routineToEdit.endDateCivil !== undefined ? routineToEdit.endDateCivil : routineToEdit.endDate;
      return endDateToMonth(src);
    }
    return "";
  });
  const [notes, setNotes] = useState(() => (routineToEdit?.notes ? routineToEdit.notes : ""));

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const resolvedEditCategory = useMemo(() => {
    if (!routineToEdit) return null;
    const fromTree = findCategoryById(categories, routineToEdit.categoryId);
    if (fromTree) return fromTree;
    if (routineToEdit.category) {
      return {
        id: routineToEdit.category.id,
        code: routineToEdit.category.code,
        name: routineToEdit.category.name,
        isActive: true,
      };
    }
    return null;
  }, [routineToEdit, categories]);

  if (!isOpen) return null;

  const modalTitle = isEditing
    ? preset
      ? `Editar Rotina — ${preset.name}`
      : `Editar Rotina — ${routineToEdit?.title}`
    : preset
      ? `Configurar Conta — ${preset.name}`
      : "Nova Conta Recorrente";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;

    setErrorMessage(null);

    if (isCustomCreate && !selectedCategoryId) {
      setErrorMessage("Selecione uma categoria financeira.");
      return;
    }

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMessage("Informe o nome da conta.");
      return;
    }

    const numAmount = parseFloat(baseAmount);
    if (isNaN(numAmount) || numAmount <= 0) {
      setErrorMessage(
        amountMode === "FIXED"
          ? "Informe um valor mensal maior que zero."
          : "Informe um valor estimado maior que zero."
      );
      return;
    }

    const numDueDay = Number(dueDay);
    if (!numDueDay || numDueDay < 1 || numDueDay > 31) {
      setErrorMessage("Informe um dia de vencimento válido (entre 1 e 31).");
      return;
    }

    if (!startMonth) {
      setErrorMessage("Informe o mês inicial.");
      return;
    }

    const formattedStartDate = monthToStartDate(startMonth);
    if (!formattedStartDate) {
      setErrorMessage("Mês inicial inválido.");
      return;
    }

    const formattedEndDate = monthToEndDate(endMonth);

    if (endMonth && formattedEndDate && formattedEndDate < formattedStartDate) {
      setErrorMessage("O mês final não pode ser anterior ao mês inicial.");
      return;
    }

    try {
      submitLockRef.current = true;
      setIsSubmitting(true);

      if (isEditing && routineToEdit) {
        await updateRoutineClient(routineToEdit.id, {
          title: trimmedTitle,
          amountMode,
          baseAmount: String(numAmount),
          dueDay: numDueDay,
          startDate: formattedStartDate,
          endDate: formattedEndDate,
          notes: notes.trim() || null,
        });
      } else {
        const targetCategoryId = isCustomCreate ? selectedCategoryId : category?.id;
        if (!targetCategoryId) {
          setErrorMessage("Categoria financeira indisponível.");
          setIsSubmitting(false);
          submitLockRef.current = false;
          return;
        }

        await createRoutineClient({
          categoryId: targetCategoryId,
          title: trimmedTitle,
          kind: "PAYABLE",
          amountMode,
          baseAmount: String(numAmount),
          frequency: "MONTHLY",
          dueDay: numDueDay,
          startDate: formattedStartDate,
          endDate: formattedEndDate,
          notes: notes.trim() || null,
        });
      }

      onSuccess();
      onClose();
    } catch (err: unknown) {
      if (err instanceof Error) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage("Erro ao salvar rotina financeira.");
      }
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSafeClose = () => {
    if (isSubmitting || submitLockRef.current) return;
    onClose();
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={handleSafeClose}
      title={modalTitle}
      isCritical={isSubmitting}
      className="max-w-lg"
      footer={
        <div className="flex items-center justify-end gap-3 w-full">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleSafeClose}
            disabled={isSubmitting}
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            form="routine-config-form"
            variant="primary"
            size="sm"
            isLoading={isSubmitting}
            disabled={isSubmitting || (isCustomCreate && payableCategories.length === 0)}
          >
            {isSubmitting ? "Salvando..." : isEditing ? "Salvar Alterações" : "Criar Rotina"}
          </Button>
        </div>
      }
    >
      <form
        id="routine-config-form"
        noValidate
        onSubmit={handleSubmit}
        className="space-y-4 text-[var(--text-primary)]"
      >
        {errorMessage && (
          <div
            role="alert"
            className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-red-400 text-xs leading-relaxed"
          >
            {errorMessage}
          </div>
        )}

        {/* Categoria Financeira */}
        {isCustomCreate ? (
          <div>
            <label
              htmlFor="routine-category-select"
              className="block text-xs font-semibold mb-1 text-[var(--text-secondary)]"
            >
              Categoria financeira
            </label>
            {payableCategories.length === 0 ? (
              <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300 text-xs space-y-1.5">
                <p>Nenhuma categoria de despesa ativa disponível para vínculo.</p>
                <Link
                  href="/admin/financeiro/categorias"
                  className="inline-block font-semibold underline text-amber-400 hover:text-amber-300"
                >
                  Ir para o cadastro de categorias
                </Link>
              </div>
            ) : (
              <select
                id="routine-category-select"
                value={selectedCategoryId}
                onChange={(e) => setSelectedCategoryId(e.target.value)}
                className="w-full min-w-0 min-h-[44px] px-3 py-2 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-raised)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand)]"
                required
              >
                <option value="">Selecione uma categoria...</option>
                {payableCategories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.code} — {cat.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        ) : (
          <div>
            <span className="block text-xs font-semibold mb-1 text-[var(--text-secondary)]">
              Categoria financeira
            </span>
            <div className="px-3 py-2 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-raised)]/60 text-[var(--text-secondary)]">
              {isEditing
                ? resolvedEditCategory
                  ? `${resolvedEditCategory.code} — ${resolvedEditCategory.name}${
                      "isActive" in resolvedEditCategory && !resolvedEditCategory.isActive
                        ? " (Inativa)"
                        : ""
                    }`
                  : "Categoria não localizada no catálogo atual"
                : category
                  ? `${category.code} — ${category.name}`
                  : preset
                    ? `${preset.code} — ${preset.name}`
                    : "Categoria indisponível"}
            </div>
          </div>
        )}

        <div>
          <label
            htmlFor="routine-title-input"
            className="block text-xs font-semibold mb-1 text-[var(--text-secondary)]"
          >
            Nome da conta
          </label>
          <input
            id="routine-title-input"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={isCustomCreate ? "Ex: Monitoramento de Segurança" : "Ex: Aluguel da Barbearia"}
            className="w-full min-w-0 min-h-[44px] px-3 py-2 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-raised)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand)]"
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="routine-amount-mode-select"
              className="block text-xs font-semibold mb-1 text-[var(--text-secondary)]"
            >
              Tipo de valor
            </label>
            <select
              id="routine-amount-mode-select"
              value={amountMode}
              onChange={(e) => setAmountMode(e.target.value as "FIXED" | "VARIABLE")}
              className="w-full min-w-0 min-h-[44px] px-3 py-2 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-raised)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand)]"
            >
              <option value="FIXED">Fixa (valor recorrente exato)</option>
              <option value="VARIABLE">Variável (valor estimado)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="routine-base-amount-input"
              className="block text-xs font-semibold mb-1 text-[var(--text-secondary)]"
            >
              {amountMode === "FIXED" ? "Valor mensal (R$)" : "Valor estimado (R$)"}
            </label>
            <input
              id="routine-base-amount-input"
              type="number"
              step="0.01"
              min="0.01"
              value={baseAmount}
              onChange={(e) => setBaseAmount(e.target.value)}
              placeholder="0,00"
              className="w-full min-w-0 min-h-[44px] px-3 py-2 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-raised)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand)]"
              required
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label
              htmlFor="routine-due-day-input"
              className="block text-xs font-semibold mb-1 text-[var(--text-secondary)]"
            >
              Dia de vencimento
            </label>
            <input
              id="routine-due-day-input"
              type="number"
              min="1"
              max="31"
              value={dueDay}
              onChange={(e) => setDueDay(Number(e.target.value))}
              className="w-full min-w-0 min-h-[44px] px-3 py-2 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-raised)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand)]"
              required
            />
          </div>

          <div>
            <label htmlFor="startMonth-input" className="block text-xs font-semibold mb-1 text-[var(--text-secondary)]">
              Mês inicial
            </label>
            <input
              id="startMonth-input"
              type="month"
              value={startMonth}
              onChange={(e) => setStartMonth(e.target.value)}
              className="w-full min-w-0 min-h-[44px] px-3 py-2 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-raised)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand)]"
              required
            />
          </div>

          <div>
            <label htmlFor="endMonth-input" className="block text-xs font-semibold mb-1 text-[var(--text-secondary)]">
              Mês final (opcional)
            </label>
            <input
              id="endMonth-input"
              type="month"
              value={endMonth}
              onChange={(e) => setEndMonth(e.target.value)}
              className="w-full min-w-0 min-h-[44px] px-3 py-2 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-raised)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand)]"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="routine-notes-input"
            className="block text-xs font-semibold mb-1 text-[var(--text-secondary)]"
          >
            Observações (opcional)
          </label>
          <textarea
            id="routine-notes-input"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Anotações adicionais..."
            className="w-full min-w-0 px-3 py-2 text-xs rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-raised)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand)] resize-none"
          />
        </div>
      </form>
    </Dialog>
  );
}
