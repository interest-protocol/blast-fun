ALTER TABLE social_accounts ADD COLUMN profile_cover_url text CHECK (char_length(profile_cover_url) BETWEEN 1 AND 2048);
