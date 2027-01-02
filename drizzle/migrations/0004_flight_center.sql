ALTER TABLE `flights` ADD `center` text;--> statement-breakpoint
-- Written by hand: only ZID's routes had been served until now (ict 0033).
UPDATE `flights` SET `center` = 'ZID';
