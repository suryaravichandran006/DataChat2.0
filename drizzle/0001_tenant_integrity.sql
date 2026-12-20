ALTER TABLE "chats" ADD CONSTRAINT "chat_tenant_owner" UNIQUE("org","owner","id");--> statement-breakpoint
ALTER TABLE "sources" ADD CONSTRAINT "source_tenant" UNIQUE("org","id");--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "member_tenant" UNIQUE("org","id");--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_org_owner_members_org_id_fk" FOREIGN KEY ("org","owner") REFERENCES "public"."members"("org","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_org_source_sources_org_id_fk" FOREIGN KEY ("org","source") REFERENCES "public"."sources"("org","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "executions" ADD CONSTRAINT "executions_org_owner_chat_chats_org_owner_id_fk" FOREIGN KEY ("org","owner","chat") REFERENCES "public"."chats"("org","owner","id") ON DELETE cascade ON UPDATE no action;
