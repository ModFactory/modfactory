-- Flows become named business tasks (e.g. "Add Customer") that participants capture, and each
-- recording becomes a capture of a flow. Existing recordings: flw_X becomes capture cap_X, under
-- a flow of its own that keeps the id flw_X, so links to it still open. A capture request is an
-- admin asking a participant to capture a flow.
-- The migrator runs this in one transaction: check foreign keys at the end, not per statement.
PRAGMA defer_foreign_keys = ON;--> statement-breakpoint
ALTER TABLE `flows` RENAME TO `__old_flows`;--> statement-breakpoint
ALTER TABLE `flow_events` RENAME TO `__old_flow_events`;--> statement-breakpoint
ALTER TABLE `blobs` RENAME TO `__old_blobs`;--> statement-breakpoint
ALTER TABLE `findings` RENAME TO `__old_findings`;--> statement-breakpoint
DROP INDEX `flows_project_idx`;--> statement-breakpoint
DROP INDEX `flow_events_pk`;--> statement-breakpoint
DROP INDEX `flow_events_type_idx`;--> statement-breakpoint
DROP INDEX `findings_flow_idx`;--> statement-breakpoint
DROP INDEX `findings_project_idx`;--> statement-breakpoint
CREATE TABLE `flows` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`created_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
CREATE TABLE `captures` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`flow_id` text NOT NULL,
	`participant_id` text NOT NULL,
	`title` text,
	`summary` text,
	`status` text DEFAULT 'capturing' NOT NULL,
	`start_url` text,
	`event_count` integer DEFAULT 0 NOT NULL,
	`started_at` text NOT NULL,
	`ended_at` text,
	`claimed_by` text,
	`claim_expires_at` text,
	`processed_at` text,
	`processed_by_model` text,
	`processed_by_user` text,
	`processed_by_client` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`flow_id`) REFERENCES `flows`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`participant_id`) REFERENCES `participants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`claimed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`processed_by_user`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
CREATE TABLE `capture_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`flow_id` text NOT NULL,
	`participant_id` text NOT NULL,
	`note` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`capture_id` text,
	`requested_by` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`flow_id`) REFERENCES `flows`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`participant_id`) REFERENCES `participants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`capture_id`) REFERENCES `captures`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`requested_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);--> statement-breakpoint
CREATE TABLE `capture_events` (
	`capture_id` text NOT NULL,
	`seq` integer NOT NULL,
	`t` integer NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	FOREIGN KEY (`capture_id`) REFERENCES `captures`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE TABLE `blobs` (
	`id` text PRIMARY KEY NOT NULL,
	`capture_id` text,
	`mime` text NOT NULL,
	`bytes` integer NOT NULL,
	`path` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`capture_id`) REFERENCES `captures`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE TABLE `findings` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`capture_id` text,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`body` text,
	`data` text NOT NULL,
	`event_refs` text DEFAULT '[]' NOT NULL,
	`created_by_model` text,
	`created_by_user` text,
	`created_by_client` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`capture_id`) REFERENCES `captures`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);--> statement-breakpoint
INSERT INTO `flows` (`id`, `project_id`, `name`, `created_at`)
SELECT `id`, `project_id`, coalesce(nullif(trim(`title`), ''), 'Untitled flow'), `created_at`
FROM `__old_flows`;--> statement-breakpoint
INSERT INTO `captures` (`id`, `flow_id`, `project_id`, `participant_id`, `title`, `summary`, `status`, `start_url`, `event_count`, `started_at`, `ended_at`, `claimed_by`, `claim_expires_at`, `processed_at`, `processed_by_model`, `processed_by_user`, `processed_by_client`, `created_at`)
SELECT 'cap_' || substr(`id`, instr(`id`, '_') + 1), `id`, `project_id`, `participant_id`, `title`, `summary`, `status`, `start_url`, `event_count`, `started_at`, `ended_at`, `claimed_by`, `claim_expires_at`, `processed_at`, `processed_by_model`, `processed_by_user`, `processed_by_client`, `created_at`
FROM `__old_flows`;--> statement-breakpoint
INSERT INTO `capture_events` (`capture_id`, `seq`, `t`, `type`, `payload`)
SELECT 'cap_' || substr(`flow_id`, instr(`flow_id`, '_') + 1), `seq`, `t`, `type`, `payload` FROM `__old_flow_events`;--> statement-breakpoint
INSERT INTO `blobs` (`id`, `capture_id`, `mime`, `bytes`, `path`, `created_at`)
SELECT `id`, 'cap_' || substr(`flow_id`, instr(`flow_id`, '_') + 1), `mime`, `bytes`, `path`, `created_at` FROM `__old_blobs`;--> statement-breakpoint
INSERT INTO `findings` (`id`, `project_id`, `capture_id`, `kind`, `title`, `body`, `data`, `event_refs`, `created_by_model`, `created_by_user`, `created_by_client`, `created_at`)
SELECT `id`, `project_id`, 'cap_' || substr(`flow_id`, instr(`flow_id`, '_') + 1), `kind`, `title`, `body`, `data`, `event_refs`, `created_by_model`, `created_by_user`, `created_by_client`, `created_at`
FROM `__old_findings`;--> statement-breakpoint
DROP TABLE `__old_findings`;--> statement-breakpoint
DROP TABLE `__old_blobs`;--> statement-breakpoint
DROP TABLE `__old_flow_events`;--> statement-breakpoint
DROP TABLE `__old_flows`;--> statement-breakpoint
CREATE INDEX `flows_project_idx` ON `flows` (`project_id`);--> statement-breakpoint
CREATE INDEX `captures_project_idx` ON `captures` (`project_id`,`status`);--> statement-breakpoint
CREATE INDEX `captures_flow_idx` ON `captures` (`flow_id`);--> statement-breakpoint
CREATE INDEX `capture_requests_participant_idx` ON `capture_requests` (`participant_id`,`status`);--> statement-breakpoint
CREATE INDEX `capture_requests_flow_idx` ON `capture_requests` (`flow_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `capture_events_pk` ON `capture_events` (`capture_id`,`seq`);--> statement-breakpoint
CREATE INDEX `capture_events_type_idx` ON `capture_events` (`capture_id`,`type`);--> statement-breakpoint
CREATE INDEX `findings_capture_idx` ON `findings` (`capture_id`,`kind`);--> statement-breakpoint
CREATE INDEX `findings_project_idx` ON `findings` (`project_id`,`kind`);
