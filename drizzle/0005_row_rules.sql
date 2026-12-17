CREATE TABLE "row_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"data_source_id" uuid,
	"table_key" text NOT NULL,
	"column_name" text NOT NULL,
	"values" jsonb NOT NULL,
	"open_tables" jsonb NOT NULL,
	CONSTRAINT "row_rules_field_unique" UNIQUE NULLS NOT DISTINCT("user_id","data_source_id","table_key","column_name")
);
--> statement-breakpoint
ALTER TABLE "row_rules" ADD CONSTRAINT "row_rules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "row_rules" ADD CONSTRAINT "row_rules_data_source_id_data_sources_id_fk" FOREIGN KEY ("data_source_id") REFERENCES "public"."data_sources"("id") ON DELETE cascade ON UPDATE no action;