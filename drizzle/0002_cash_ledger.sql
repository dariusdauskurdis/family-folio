CREATE TABLE `cash_transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`type` text NOT NULL,
	`booked_date` text NOT NULL,
	`value_date` text NOT NULL,
	`amount` text NOT NULL,
	`currency` text DEFAULT 'NOK' NOT NULL,
	`transfer_id` text,
	`reference` text,
	`source` text,
	`notes` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `cash_transactions_account_idx` ON `cash_transactions` (`account_id`,`value_date`);--> statement-breakpoint
CREATE INDEX `cash_transactions_transfer_idx` ON `cash_transactions` (`transfer_id`);--> statement-breakpoint
ALTER TABLE `transactions` ADD `settlement_date` text;