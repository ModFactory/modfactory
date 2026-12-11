ALTER TABLE `participants` ADD `email` text;--> statement-breakpoint
ALTER TABLE `participants` ADD `invite_hash` text;--> statement-breakpoint
ALTER TABLE `participants` ADD `invited_at` text;--> statement-breakpoint
ALTER TABLE `participants` ADD `invite_expires_at` text;--> statement-breakpoint
ALTER TABLE `participants` ADD `invite_used_at` text;--> statement-breakpoint
CREATE UNIQUE INDEX `participants_invite_hash_unique` ON `participants` (`invite_hash`);