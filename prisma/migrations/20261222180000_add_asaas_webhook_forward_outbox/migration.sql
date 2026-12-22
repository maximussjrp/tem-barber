-- Exclusively additive migration: durable outbox for shared Asaas webhook routing (Tem Barber -> RitmoEla)
-- Zero alterations to existing Tem Barber tables. Safe for image rollback without destructive DB downgrade.

CREATE TABLE IF NOT EXISTS "asaas_webhook_forward_outbox" (
  "id" TEXT NOT NULL,
  "source_account" VARCHAR(64) NOT NULL DEFAULT 'asaas_prod',
  "source_environment" VARCHAR(24) NOT NULL DEFAULT 'production',
  "asaas_event_id" VARCHAR(160),
  "payload_fingerprint" VARCHAR(64) NOT NULL,
  "target_system" VARCHAR(32) NOT NULL,
  "event" VARCHAR(80) NOT NULL,
  "external_reference" TEXT,
  "payload_sanitized" JSONB NOT NULL,
  "status" VARCHAR(32) NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "next_retry_at" TIMESTAMP(3),
  "locked_at" TIMESTAMP(3),
  "lock_token" VARCHAR(64),
  "last_http_status" INTEGER,
  "last_receipt_status" VARCHAR(48),
  "last_error" TEXT,
  "delivered_at" TIMESTAMP(3),
  "reconciled_by" VARCHAR(120),
  "reconciled_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "asaas_webhook_forward_outbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "asaas_webhook_forward_outbox_source_account_source_environm_key"
  ON "asaas_webhook_forward_outbox"("source_account", "source_environment", "asaas_event_id");

CREATE INDEX IF NOT EXISTS "asaas_webhook_forward_outbox_status_next_retry_at_idx"
  ON "asaas_webhook_forward_outbox"("status", "next_retry_at");

CREATE INDEX IF NOT EXISTS "asaas_webhook_forward_outbox_status_locked_at_idx"
  ON "asaas_webhook_forward_outbox"("status", "locked_at");

CREATE INDEX IF NOT EXISTS "asaas_webhook_forward_outbox_target_system_status_idx"
  ON "asaas_webhook_forward_outbox"("target_system", "status");
