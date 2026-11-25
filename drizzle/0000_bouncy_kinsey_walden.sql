CREATE TABLE `provider_state` (
	`provider` text PRIMARY KEY NOT NULL,
	`next_at` integer DEFAULT 0 NOT NULL,
	`circuit_until` integer DEFAULT 0 NOT NULL,
	`failures` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `search_cache` (
	`key` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`stale_until` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `search_locks` (
	`key` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`expires_at` integer NOT NULL
);
