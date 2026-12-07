CREATE TYPE "RefreshMode" AS ENUM ('FULL', 'QUICK_AI', 'QUICK_CUSTOM');
CREATE TYPE "RefreshResult" AS ENUM ('INDEPENDENT', 'NUDGED', 'REVISIT', 'SKIPPED');
CREATE TYPE "RefreshFollowUp" AS ENUM ('CLARIFICATION', 'NUDGE');

CREATE TABLE "refresh_sessions" (
    "id" UUID NOT NULL,
    "user_profile_id" UUID NOT NULL,
    "mode" "RefreshMode" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    CONSTRAINT "refresh_sessions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "refresh_sessions_user_profile_id_fkey"
        FOREIGN KEY ("user_profile_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "refresh_questions" (
    "session_id" UUID NOT NULL,
    "problem_id" UUID NOT NULL,
    "pattern_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "revision" SMALLINT NOT NULL DEFAULT 0,
    "follow_up_kind" "RefreshFollowUp",
    "follow_up" VARCHAR(350),
    "result" "RefreshResult",
    "feedback" VARCHAR(800),
    "reviewed_at" TIMESTAMPTZ(3),
    CONSTRAINT "refresh_questions_pkey" PRIMARY KEY ("session_id", "position"),
    CONSTRAINT "refresh_questions_session_id_fkey"
        FOREIGN KEY ("session_id") REFERENCES "refresh_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "refresh_questions_problem_id_fkey"
        FOREIGN KEY ("problem_id") REFERENCES "problems"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "refresh_questions_pattern_id_fkey"
        FOREIGN KEY ("pattern_id") REFERENCES "patterns"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "refresh_sessions_user_profile_id_created_at_idx" ON "refresh_sessions"("user_profile_id", "created_at");
CREATE UNIQUE INDEX "refresh_questions_session_id_problem_id_key" ON "refresh_questions"("session_id", "problem_id");
CREATE UNIQUE INDEX "refresh_questions_session_id_pattern_id_key" ON "refresh_questions"("session_id", "pattern_id");
CREATE INDEX "refresh_questions_problem_id_idx" ON "refresh_questions"("problem_id");
CREATE INDEX "refresh_questions_pattern_id_idx" ON "refresh_questions"("pattern_id");

ALTER TABLE "refresh_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "refresh_questions" ENABLE ROW LEVEL SECURITY;
