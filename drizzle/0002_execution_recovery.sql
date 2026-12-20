ALTER TABLE "executions" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "request_key" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "owner_request" ON "executions" USING btree ("org","owner","request_key");