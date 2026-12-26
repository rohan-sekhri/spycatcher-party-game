CREATE TABLE IF NOT EXISTS `rooms` (
	`code` text PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL,
	`expires` integer NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `rooms_expiry` ON `rooms` (`expires`);
