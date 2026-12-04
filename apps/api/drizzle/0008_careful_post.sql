ALTER TABLE `trip_items` ADD `gst_included` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `trips` ADD `supplier_id` text;