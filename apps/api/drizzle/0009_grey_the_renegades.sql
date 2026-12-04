CREATE TABLE `packs` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant_id` text NOT NULL,
	`business_id` text NOT NULL,
	`code` text NOT NULL,
	`kind` text NOT NULL,
	`product_id` text NOT NULL,
	`qty` integer NOT NULL,
	`status` text DEFAULT 'IN_STOCK' NOT NULL,
	`parent_id` text,
	`sale_id` text,
	`created_at` integer NOT NULL,
	`closed_at` integer,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `packs_code_uq` ON `packs` (`tenant_id`,`code`);--> statement-breakpoint
CREATE INDEX `packs_product_idx` ON `packs` (`tenant_id`,`product_id`,`status`);