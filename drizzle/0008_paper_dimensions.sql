ALTER TABLE `package_versions` ADD `claim_repository` text;--> statement-breakpoint
ALTER TABLE `package_versions` ADD `claim_commit` text;--> statement-breakpoint
ALTER TABLE `package_versions` ADD `claim_workflow` text;--> statement-breakpoint
ALTER TABLE `package_versions` ADD `claim_read` integer;--> statement-breakpoint
ALTER TABLE `packages` ADD `token_lockout` text;