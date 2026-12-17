CREATE TABLE "field_names" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"data_source_id" uuid,
	"table_key" text NOT NULL,
	"column_name" text,
	"label" text NOT NULL,
	"description" text NOT NULL,
	"hidden" boolean NOT NULL,
	CONSTRAINT "field_names_field_unique" UNIQUE NULLS NOT DISTINCT("data_source_id","table_key","column_name")
);
--> statement-breakpoint
ALTER TABLE "field_names" ADD CONSTRAINT "field_names_data_source_id_data_sources_id_fk" FOREIGN KEY ("data_source_id") REFERENCES "public"."data_sources"("id") ON DELETE cascade ON UPDATE no action;