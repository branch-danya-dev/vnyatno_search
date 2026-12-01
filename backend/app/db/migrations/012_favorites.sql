CREATE TABLE favorites (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id bigint NOT NULL REFERENCES participant_accounts(telegram_id) ON DELETE CASCADE,
    mode text NOT NULL CHECK (mode IN ('work','hire')),
    offer_id uuid REFERENCES offers(id) ON DELETE CASCADE,
    resume_id uuid REFERENCES resumes(id) ON DELETE CASCADE,
    case_id uuid REFERENCES portfolio_cases(id) ON DELETE CASCADE,
    entity_type text GENERATED ALWAYS AS (CASE WHEN offer_id IS NOT NULL THEN 'offer'
        WHEN resume_id IS NOT NULL THEN 'resume' ELSE 'portfolio_case' END) STORED,
    target_id uuid GENERATED ALWAYS AS (coalesce(offer_id,resume_id,case_id)) STORED,
    saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (num_nonnulls(offer_id,resume_id,case_id)=1),
    CHECK ((offer_id IS NULL OR mode='work') AND (resume_id IS NULL OR mode='hire')),
    UNIQUE(owner_id,mode,entity_type,target_id)
);
CREATE INDEX favorites_recent ON favorites(owner_id,mode,saved_at DESC,id DESC);
CREATE INDEX favorites_type_recent ON favorites(owner_id,mode,entity_type,saved_at DESC,id DESC);
CREATE INDEX favorites_offer_fk ON favorites(offer_id) WHERE offer_id IS NOT NULL;
CREATE INDEX favorites_resume_fk ON favorites(resume_id) WHERE resume_id IS NOT NULL;
CREATE INDEX favorites_case_fk ON favorites(case_id) WHERE case_id IS NOT NULL;
