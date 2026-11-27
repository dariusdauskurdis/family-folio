CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`profile_id` text NOT NULL,
	`name` text NOT NULL,
	`broker` text,
	`account_type` text DEFAULT 'unknown' NOT NULL,
	`currency` text DEFAULT 'NOK' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_profile_name_uq` ON `accounts` (`profile_id`,`name`);--> statement-breakpoint
CREATE TABLE `company_research` (
	`id` text PRIMARY KEY NOT NULL,
	`instrument_id` text NOT NULL,
	`as_of` text NOT NULL,
	`summary` text NOT NULL,
	`evidence` text NOT NULL,
	`risks` text NOT NULL,
	`catalysts` text NOT NULL,
	`agent` text NOT NULL,
	`model` text,
	`sources` text NOT NULL,
	`run_id` text NOT NULL,
	FOREIGN KEY (`instrument_id`) REFERENCES `instruments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`run_id`) REFERENCES `research_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `daily_prices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`instrument_id` text NOT NULL,
	`date` text NOT NULL,
	`open` text,
	`high` text,
	`low` text,
	`close` text NOT NULL,
	`adjustment` text NOT NULL,
	`volume` text,
	`currency` text NOT NULL,
	`provider` text NOT NULL,
	`source_url` text,
	`retrieved_at` text NOT NULL,
	`run_id` text,
	FOREIGN KEY (`instrument_id`) REFERENCES `instruments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`run_id`) REFERENCES `research_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `daily_prices_uq` ON `daily_prices` (`instrument_id`,`date`,`adjustment`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`instrument_id` text,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`event_date` text NOT NULL,
	`event_time` text,
	`timezone` text,
	`status` text NOT NULL,
	`source_url` text NOT NULL,
	`relevance` text,
	`retrieved_at` text NOT NULL,
	`run_id` text,
	FOREIGN KEY (`instrument_id`) REFERENCES `instruments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`run_id`) REFERENCES `research_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `events_date_idx` ON `events` (`event_date`);--> statement-breakpoint
CREATE TABLE `fx_rates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`currency` text NOT NULL,
	`date` text NOT NULL,
	`rate` text NOT NULL,
	`provider` text NOT NULL,
	`source_url` text,
	`retrieved_at` text NOT NULL,
	`run_id` text,
	FOREIGN KEY (`run_id`) REFERENCES `research_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fx_rates_currency_date_uq` ON `fx_rates` (`currency`,`date`);--> statement-breakpoint
CREATE TABLE `instruments` (
	`id` text PRIMARY KEY NOT NULL,
	`ticker` text NOT NULL,
	`mic` text NOT NULL,
	`name` text NOT NULL,
	`currency` text NOT NULL,
	`sector` text,
	`country` text,
	`isin` text,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `instruments_ticker_mic_uq` ON `instruments` (`ticker`,`mic`);--> statement-breakpoint
CREATE TABLE `news` (
	`id` text PRIMARY KEY NOT NULL,
	`canonical_url` text NOT NULL,
	`title` text NOT NULL,
	`publisher` text NOT NULL,
	`published_at` text NOT NULL,
	`retrieved_at` text NOT NULL,
	`summary` text NOT NULL,
	`relevance` text NOT NULL,
	`classification` text NOT NULL,
	`topic` text,
	`run_id` text,
	FOREIGN KEY (`run_id`) REFERENCES `research_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `news_canonical_url_unique` ON `news` (`canonical_url`);--> statement-breakpoint
CREATE TABLE `news_instruments` (
	`news_id` text NOT NULL,
	`instrument_id` text NOT NULL,
	PRIMARY KEY(`news_id`, `instrument_id`),
	FOREIGN KEY (`news_id`) REFERENCES `news`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`instrument_id`) REFERENCES `instruments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `portfolio_analyses` (
	`id` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`as_of` text NOT NULL,
	`transaction_fingerprint` text NOT NULL,
	`market_snapshot` text DEFAULT '{}' NOT NULL,
	`horizon` text NOT NULL,
	`analysis` text NOT NULL,
	`agent` text NOT NULL,
	`model` text,
	`sources` text NOT NULL,
	`run_id` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `research_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`base_currency` text DEFAULT 'NOK' NOT NULL,
	`preferences` text DEFAULT '{}' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `quotes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`instrument_id` text NOT NULL,
	`price` text NOT NULL,
	`currency` text NOT NULL,
	`market_timestamp` text NOT NULL,
	`retrieved_at` text NOT NULL,
	`provider` text NOT NULL,
	`source_url` text,
	`quote_type` text NOT NULL,
	`session` text NOT NULL,
	`delay_minutes` integer,
	`run_id` text,
	FOREIGN KEY (`instrument_id`) REFERENCES `instruments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`run_id`) REFERENCES `research_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quotes_instrument_ts_uq` ON `quotes` (`instrument_id`,`market_timestamp`);--> statement-breakpoint
CREATE TABLE `recommendations` (
	`id` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`instrument_id` text,
	`action` text NOT NULL,
	`rationale` text NOT NULL,
	`horizon` text NOT NULL,
	`reference_price` text,
	`reference_currency` text,
	`reference_quote_at` text,
	`invalidation_conditions` text NOT NULL,
	`analysis_id` text,
	`transaction_fingerprint` text,
	`agent` text NOT NULL,
	`created_at` text NOT NULL,
	`run_id` text NOT NULL,
	FOREIGN KEY (`instrument_id`) REFERENCES `instruments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`analysis_id`) REFERENCES `portfolio_analyses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`run_id`) REFERENCES `research_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `research_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`agent` text NOT NULL,
	`model` text,
	`started_at` text NOT NULL,
	`finished_at` text NOT NULL,
	`scope` text NOT NULL,
	`status` text NOT NULL,
	`errors` text DEFAULT '[]' NOT NULL,
	`warnings` text DEFAULT '[]' NOT NULL,
	`source_coverage` text DEFAULT '{}' NOT NULL,
	`checksum` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sources` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` text NOT NULL,
	`source_key` text NOT NULL,
	`url` text NOT NULL,
	`title` text,
	`publisher` text,
	`published_at` text,
	`retrieved_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `research_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sources_run_key_uq` ON `sources` (`run_id`,`source_key`);--> statement-breakpoint
CREATE TABLE `transaction_audit` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`transaction_id` text NOT NULL,
	`operation` text NOT NULL,
	`previous_values` text,
	`new_values` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`instrument_id` text NOT NULL,
	`type` text NOT NULL,
	`executed_at` text NOT NULL,
	`sequence` integer NOT NULL,
	`quantity` text NOT NULL,
	`price` text NOT NULL,
	`currency` text NOT NULL,
	`fee_amount` text DEFAULT '0' NOT NULL,
	`fee_currency` text NOT NULL,
	`fx_rate` text NOT NULL,
	`fx_source` text NOT NULL,
	`broker_reference` text,
	`notes` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instrument_id`) REFERENCES `instruments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_sequence_uq` ON `transactions` (`sequence`);--> statement-breakpoint
CREATE INDEX `transactions_account_instrument_idx` ON `transactions` (`account_id`,`instrument_id`);--> statement-breakpoint
CREATE TABLE `watchlist` (
	`id` text PRIMARY KEY NOT NULL,
	`instrument_id` text NOT NULL,
	`profile_id` text,
	`notes` text,
	`target_price` text,
	`target_currency` text,
	`added_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`instrument_id`) REFERENCES `instruments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE no action
);
