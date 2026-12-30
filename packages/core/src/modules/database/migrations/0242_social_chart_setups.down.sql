-- Erases every saved chart setup. To take the feature back, revert the code and keep the tables.
SET LOCAL lock_timeout = '3s';
DROP TRIGGER social_erase_chart_setup ON social_account_deletions;
DROP FUNCTION social_erase_chart_setup();
DROP TABLE social_chart_writers;
DROP TABLE social_chart_drawings;
DROP TABLE social_chart_setups;
DROP TABLE social_chart_layouts;
