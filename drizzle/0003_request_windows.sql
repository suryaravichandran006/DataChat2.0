CREATE TABLE "request_windows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject" text NOT NULL,
	"created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "window_subject" ON "request_windows" USING btree ("subject","created");--> statement-breakpoint
CREATE INDEX "window_expiry" ON "request_windows" USING btree ("created");