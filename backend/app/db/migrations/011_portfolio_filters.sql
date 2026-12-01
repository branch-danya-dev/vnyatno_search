CREATE INDEX portfolio_direction_terms ON portfolio_cases USING gin(discovery_words(card->>'direction')) WHERE status='published';
CREATE INDEX portfolio_skill_terms ON portfolio_cases USING gin(discovery_words(card->>'skills')) WHERE status='published';
