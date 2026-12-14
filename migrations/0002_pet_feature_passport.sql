/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
-- Add individual Pet Feature Passport JSON and onboarding completion flag
ALTER TABLE pets ADD COLUMN trait_passport_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE pets ADD COLUMN passport_completed INTEGER NOT NULL DEFAULT 0;
