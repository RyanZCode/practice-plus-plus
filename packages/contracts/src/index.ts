import { z } from "zod";
import { contextRequestSchema } from "./context.js";
import {
  attemptSummaryInputSchema,
  conversationSummarySchema,
  memorySuggestionSchema,
} from "./learnerContext.js";

export * from "./learnerContext.js";
export * from "./context.js";

export const deleteAccountSchema = z.object({ confirmation: z.literal("DELETE") }).strict();

export const providerIdSchema = z.enum(["openai"]);
export type ProviderId = z.infer<typeof providerIdSchema>;

export const reasoningEffortValues = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;
export const reasoningEffortSchema = z.enum(reasoningEffortValues);
export type ReasoningEffort = z.infer<typeof reasoningEffortSchema>;

export const problemDifficultyPreferenceSchema = z.enum(["ANY", "EASIER", "MEDIUM_ONLY"]);
export type ProblemDifficultyPreference = z.infer<typeof problemDifficultyPreferenceSchema>;

export const openAiModels = [
  "gpt-6-luna",
  "gpt-6.1-sol",
  "gpt-6-astra",
  "gpt-5.6-luna",
  "gpt-5.6-terra",
  "gpt-5.6-sol",
  "gpt-5.5",
  "gpt-5.4-mini",
  "gpt-5.4",
] as const;
export const modelNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/);

export const providerSelectionSchema = z.strictObject({
  providerId: providerIdSchema,
  model: modelNameSchema,
  reasoningEffort: reasoningEffortSchema.optional(),
});
export type ProviderSelection = z.infer<typeof providerSelectionSchema>;

export const providerModelSchema = z.strictObject({
  id: modelNameSchema,
  reasoningEfforts: z.array(reasoningEffortSchema).default([]),
});
export type ProviderModel = z.infer<typeof providerModelSchema>;

export const providerModelDiscoveryRequestSchema = z.strictObject({
  providerId: providerIdSchema,
  apiKey: z.string().regex(/^[\x21-\x7e]{1,4096}$/),
  refresh: z.boolean().optional(),
});
export type ProviderModelDiscoveryRequest = z.infer<typeof providerModelDiscoveryRequestSchema>;

export const providerModelDiscoveryStateSchema = z.enum(["READY", "EMPTY"]);
export type ProviderModelDiscoveryState = z.infer<typeof providerModelDiscoveryStateSchema>;

export const providerModelDiscoveryResponseSchema = z.strictObject({
  providerId: providerIdSchema,
  state: providerModelDiscoveryStateSchema,
  models: z.array(providerModelSchema),
});
export type ProviderModelDiscoveryResponse = z.infer<typeof providerModelDiscoveryResponseSchema>;

export const coachRequestSchema = z
  .strictObject({
    selection: providerSelectionSchema,
    apiKey: z.string().regex(/^[\x21-\x7e]{1,4096}$/),
    purpose: z.enum(["GENERAL", "PLANNING"]),
    messages: contextRequestSchema.shape.messages.unwrap().min(1).max(12),
  })
  .refine((request) => request.messages.at(-1)?.role === "user");
export type CoachRequest = z.infer<typeof coachRequestSchema>;

const refreshAiFields = {
  selection: providerSelectionSchema,
  apiKey: coachRequestSchema.shape.apiKey,
};

const refreshPatternIdsSchema = z.array(z.uuid()).min(1).max(16);
export const refreshStartSchema = z.discriminatedUnion("mode", [
  z.strictObject({ ...refreshAiFields, mode: z.literal("FULL") }),
  z.strictObject({ ...refreshAiFields, mode: z.literal("QUICK_AI") }),
  z.strictObject({
    ...refreshAiFields,
    mode: z.literal("QUICK_CUSTOM"),
    patternIds: refreshPatternIdsSchema.refine((ids) => new Set(ids).size === ids.length),
  }),
]);
export type RefreshStart = z.infer<typeof refreshStartSchema>;

export const refreshPatternSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
});
export const refreshPatternsSchema = z.array(refreshPatternSchema);

export const refreshResultSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("SKIPPED") }),
  z.strictObject({
    status: z.enum(["INDEPENDENT", "NUDGED", "REVISIT"]),
    feedback: z.string().trim().min(1).max(800),
  }),
]);
export type RefreshResult = z.infer<typeof refreshResultSchema>;

export const refreshCoachReplySchema = z.union([
  z.strictObject({ status: z.literal("UNVERIFIED") }),
  z.strictObject({
    status: z.literal("FOLLOW_UP"),
    kind: z.enum(["CLARIFICATION", "NUDGE"]),
    question: z.string().trim().min(1).max(350),
  }),
  z.strictObject({
    status: z.enum(["INDEPENDENT", "REVISIT"]),
    feedback: z.string().trim().min(1).max(800),
  }),
]);

const refreshProblemSchema = z.strictObject({
  id: z.uuid(),
  leetcodeId: z.number().int().positive(),
  title: z.string(),
  url: z.url(),
});

export const refreshSessionSchema = z.strictObject({
  id: z.uuid(),
  mode: z.enum(["FULL", "QUICK_AI", "QUICK_CUSTOM"]),
  canceled: z.boolean(),
  total: z.number().int().min(1).max(16),
  completed: z.array(
    z.strictObject({
      pattern: refreshPatternSchema,
      result: refreshResultSchema,
    }),
  ),
  current: z
    .strictObject({
      problem: refreshProblemSchema,
      revision: z.number().int().nonnegative(),
      followUp: z
        .strictObject({
          kind: z.enum(["CLARIFICATION", "NUDGE"]),
          question: z.string(),
        })
        .nullable(),
    })
    .nullable(),
});
export type RefreshSession = z.infer<typeof refreshSessionSchema>;
export const refreshHomeSchema = z.strictObject({
  patterns: refreshPatternsSchema,
  session: refreshSessionSchema.nullable(),
});

export const refreshActionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    ...refreshAiFields,
    problemId: z.uuid(),
    revision: z.number().int().nonnegative(),
    action: z.literal("ANSWER"),
    answer: z.string().trim().min(1).max(2000),
  }),
  z.strictObject({
    ...refreshAiFields,
    problemId: z.uuid(),
    revision: z.number().int().nonnegative(),
    action: z.enum(["NUDGE", "REVEAL"]),
  }),
  z.strictObject({
    problemId: z.uuid(),
    revision: z.number().int().nonnegative(),
    action: z.literal("SKIP"),
  }),
]);
export type RefreshAction = z.infer<typeof refreshActionSchema>;

export const tutorHintNames = ["Small nudge", "Key idea", "Approach outline"] as const;

export const tutorHelpSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("CONCEPTUAL_HINT"), hintLevel: z.number().int().min(1).max(3) }),
  z.strictObject({
    type: z.enum(["CLARIFICATION", "DEBUGGING", "OPTIMIZATION", "SOLUTION_REVIEW"]),
  }),
]);
export type TutorHelp = z.infer<typeof tutorHelpSchema>;
export const tutorRequestSchema = z
  .strictObject({
    selection: providerSelectionSchema,
    apiKey: z.string().regex(/^[\x21-\x7e]{1,4096}$/),
    attemptId: z.uuid(),
    help: tutorHelpSchema,
    messages: contextRequestSchema.shape.messages.unwrap().min(1).max(12),
  })
  .refine((request) => request.messages.at(-1)?.role === "user");
export type TutorRequest = z.infer<typeof tutorRequestSchema>;

export const coachEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("text"), text: z.string() }),
  z.strictObject({ type: z.literal("done") }),
  z.strictObject({ type: z.literal("error"), error: z.string().max(200) }),
]);
export type CoachEvent = z.infer<typeof coachEventSchema>;

const checkpointFields = {
  checkpointId: z.uuid().optional(),
  selection: providerSelectionSchema,
  apiKey: z.string().regex(/^[\x21-\x7e]{1,4096}$/),
  messages: contextRequestSchema.shape.messages.unwrap().min(2).max(12),
};
export const checkpointRequestSchema = z.discriminatedUnion("mode", [
  z.strictObject({ ...checkpointFields, mode: z.literal("COACH"), attemptId: z.null() }),
  z.strictObject({
    ...checkpointFields,
    mode: z.literal("ATTEMPT_TUTOR"),
    attemptId: z.uuid(),
    phase: z.enum(["INDEPENDENT", "SOLUTION_REVIEW", "RESULT"]).optional(),
  }),
]);
export type CheckpointRequest = z.infer<typeof checkpointRequestSchema>;

export const checkpointResponseSchema = z.strictObject({
  summary: conversationSummarySchema,
  attemptSummary: attemptSummaryInputSchema.nullable(),
  memorySuggestions: z.array(memorySuggestionSchema).max(5),
});
export type CheckpointResponse = z.infer<typeof checkpointResponseSchema>;

export const externalAiExportRequestSchema = z
  .strictObject({
    policy: contextRequestSchema.shape.policy,
    currentCode: z.string().min(1).max(16000).optional(),
  })
  .superRefine((request, context) => {
    if (
      request.currentCode !== undefined &&
      !(
        request.policy.mode === "ATTEMPT_TUTOR" &&
        request.policy.phase === "HELP" &&
        request.policy.help === "DEBUGGING"
      )
    ) {
      context.addIssue({
        code: "custom",
        message: "Current code is available only for an intentional debugging export",
        path: ["currentCode"],
      });
    }
  });
export type ExternalAiExportRequest = z.infer<typeof externalAiExportRequestSchema>;

export const externalAiExportResponseSchema = z.strictObject({
  filename: z.string().regex(/^practice-plus-plus-context-\d{4}-\d{2}-\d{2}\.md$/),
  markdown: z
    .string()
    .min(1)
    .max(128 * 1024),
});
export type ExternalAiExportResponse = z.infer<typeof externalAiExportResponseSchema>;

const assessmentTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine(
    (text) =>
      !/`|~~~|(?:^|\n)\s*(?:function|class|const|let|var|def|import|return)\b|=>/u.test(text),
    { message: "Use an assessment without code excerpts" },
  );

export const assessmentEvidenceSchema = z.enum([
  "ATTEMPT",
  "COMPLETED_CODE",
  "CURRENT_SUMMARY",
  "ASSISTANCE_EVENTS",
  "ATTEMPT_SUMMARY",
  "CONVERSATION_SUMMARY",
  "TUTOR_CONVERSATION",
  "LEARNER_CONTEXT",
  "CURRENT_DETAILS",
]);
export const attemptAssessmentDraftInputSchema = z.strictObject({
  outcome: z.enum(["INDEPENDENT", "ASSISTED", "GAVE_UP"]),
  confidence: z.enum(["CONFIDENT", "SHAKY"]).nullable(),
  optimality: z.enum(["OPTIMAL", "SUBOPTIMAL", "UNKNOWN"]).nullable(),
  timeSpentSeconds: z.number().int().nonnegative().max(2147483647).nullable(),
  approach: assessmentTextSchema.nullable(),
  notes: assessmentTextSchema.nullable(),
  reproducedFromMemory: z.boolean().nullable(),
  summary: attemptSummaryInputSchema.nullable(),
  transferPattern: z.string().trim().min(1).max(100).nullable().optional(),
  transferReason: assessmentTextSchema.nullable().optional(),
  evidence: z
    .array(assessmentEvidenceSchema)
    .min(1)
    .max(4)
    .refine((evidence) => new Set(evidence).size === evidence.length, {
      message: "Evidence categories must be unique",
    }),
});
export type AttemptAssessmentDraftInput = z.infer<typeof attemptAssessmentDraftInputSchema>;

export const attemptAssessmentDraftSchema = attemptAssessmentDraftInputSchema.extend({
  outcome: z.enum(["INDEPENDENT", "ASSISTED", "GAVE_UP", "INCOMPLETE"]),
  id: z.uuid(),
  attemptId: z.uuid(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AttemptAssessmentDraft = z.infer<typeof attemptAssessmentDraftSchema>;
export const attemptAssessmentDraftResponseSchema = z.strictObject({
  draft: attemptAssessmentDraftSchema.nullable(),
});

export const memorySuggestionListResponseSchema = z.strictObject({
  memorySuggestions: z.array(memorySuggestionSchema).max(50),
});
export type MemorySuggestionListResponse = z.infer<typeof memorySuggestionListResponseSchema>;

export const providersResponseSchema = z.strictObject({
  providers: z.array(z.strictObject({ id: providerIdSchema, name: z.string() })),
});
export type ProvidersResponse = z.infer<typeof providersResponseSchema>;

export const reviewRankingReasonSchema = z.discriminatedUnion("code", [
  z.strictObject({ code: z.literal("OVERDUE_REVIEW"), daysOverdue: z.number().int().positive() }),
  z.strictObject({ code: z.literal("REVIEW_DUE_TODAY") }),
  z.strictObject({ code: z.literal("REVIEW_URGENCY"), urgency: z.enum(["LOW", "MEDIUM", "HIGH"]) }),
]);
export type ReviewRankingReason = z.infer<typeof reviewRankingReasonSchema>;

export const freshRankingReasonSchema = z.strictObject({
  code: z.enum([
    "UNTESTED_PATTERN",
    "LIMITED_PATTERN_EVIDENCE",
    "WEAK_PATTERN",
    "STALE_PATTERN",
    "FRESH_PRACTICE",
    "RECENT_PATTERN_CONCENTRATION",
  ]),
});
export type FreshRankingReason = z.infer<typeof freshRankingReasonSchema>;

const wholeDaysSchema = z.number().int().min(1).max(90);

export const practiceSettingsSchema = z
  .strictObject({
    defaultAiModel: modelNameSchema,
    reasoningEffort: reasoningEffortSchema.nullable().default(null),
    attemptTimerMinutes: z.number().int().min(1).max(180),
    openLeetCodeOnStart: z.boolean().default(true),
    allowPremiumProblems: z.boolean(),
    difficultyPreference: problemDifficultyPreferenceSchema,
    preferredLanguage: z.string().trim().min(1).max(50).nullable().default(null),
    dailyTarget: z.number().int().min(1).max(20),
    redoIntervals: z.strictObject({
      high: wholeDaysSchema,
      low: wholeDaysSchema,
      medium: wholeDaysSchema,
    }),
    resetTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    timeZone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(isValidTimeZone, { message: "Invalid time zone" }),
  })
  .refine((settings) => settings.redoIntervals.high <= settings.redoIntervals.medium, {
    message: "Medium interval must be at least the high interval",
    path: ["redoIntervals", "medium"],
  })
  .refine((settings) => settings.redoIntervals.medium <= settings.redoIntervals.low, {
    message: "Low interval must be at least the medium interval",
    path: ["redoIntervals", "low"],
  });

export const practiceSettingsResponseSchema = z.strictObject({
  settings: practiceSettingsSchema.nullable(),
});

export type PracticeSettings = z.infer<typeof practiceSettingsSchema>;
export type PracticeSettingsResponse = z.infer<typeof practiceSettingsResponseSchema>;

export const mvpPatternNames = [
  "Arrays & Hashing",
  "Two Pointers",
  "Sliding Window",
  "Stack",
  "Binary Search",
  "Linked List",
  "Trees",
  "Heap / Priority Queue",
  "Backtracking",
  "Tries",
  "Graphs",
  "Dynamic Programming",
  "Greedy",
  "Intervals",
  "Math",
  "Bit Manipulation",
] as const;

export const catalogImportSourceSchema = z.strictObject({
  kind: z.enum(["CURATED", "LLM_GENERATED"]),
  name: z.string().trim().min(1).max(255),
});

export const catalogImportRequestSchema = z.strictObject({
  version: z.literal(1),
  source: catalogImportSourceSchema,
  rows: z.array(z.unknown()).min(1).max(200),
});

export const catalogImportRowSchema = z
  .strictObject({
    leetcodeId: z.number().int().positive(),
    slug: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    title: z.string().trim().min(1).max(255),
    difficulty: z.enum(["EASY", "MEDIUM", "HARD"]),
    url: z.string().url().max(500),
    availability: z.enum(["AVAILABLE", "PAID_ONLY", "UNAVAILABLE"]).default("AVAILABLE"),
    patterns: z
      .array(z.enum(mvpPatternNames))
      .min(1)
      .max(3)
      .refine((patterns) => new Set(patterns).size === patterns.length, {
        message: "Pattern names must be unique",
      }),
  })
  .superRefine((row, context) => {
    if (row.url !== `https://leetcode.com/problems/${row.slug}/`) {
      context.addIssue({
        code: "custom",
        message: "URL must be the canonical LeetCode URL for the slug",
        path: ["url"],
      });
    }
  });

export const catalogImportErrorSchema = z.strictObject({
  row: z.number().int().positive(),
  code: z.enum(["INVALID_ROW", "DUPLICATE_LEETCODE_ID", "DUPLICATE_SLUG", "UNKNOWN_PATTERN"]),
  message: z.string().min(1),
});

export const catalogImportResponseSchema = z.strictObject({
  batchId: z.string().uuid().nullable(),
  importedCount: z.number().int().nonnegative(),
  errors: z.array(catalogImportErrorSchema),
});

export type CatalogImportError = z.infer<typeof catalogImportErrorSchema>;
export type CatalogImportRow = z.infer<typeof catalogImportRowSchema>;
export type CatalogImportSource = z.infer<typeof catalogImportSourceSchema>;
export type CatalogImportResponse = z.infer<typeof catalogImportResponseSchema>;

export const catalogProblemSchema = z.strictObject({
  id: z.string().uuid(),
  leetcodeId: z.number().int().positive(),
  slug: z.string(),
  title: z.string(),
  difficulty: z.enum(["EASY", "MEDIUM", "HARD"]),
  url: z.string().url(),
  availability: z.enum(["AVAILABLE", "PAID_ONLY", "UNAVAILABLE"]),
});

export const catalogListProblemSchema = catalogProblemSchema.extend({
  solved: z.boolean(),
});

export const catalogPageSize = 100;
export const catalogProgressSchema = z.enum(["SOLVED", "UNSOLVED"]);
export const catalogSortSchema = z.enum(["DIFFICULTY", "LEETCODE_ID", "TITLE"]);
export const catalogSortDirectionSchema = z.enum(["ASC", "DESC"]);
export const catalogListQuerySchema = z.strictObject({
  query: z.string().trim().max(100),
  difficulty: z.array(catalogProblemSchema.shape.difficulty).max(3),
  availability: z.array(catalogProblemSchema.shape.availability).max(3),
  progress: z.array(catalogProgressSchema).max(2),
  sort: catalogSortSchema,
  sortDirection: catalogSortDirectionSchema,
  page: z.number().int().nonnegative(),
});

export const catalogResponseSchema = z.strictObject({
  problems: z.array(catalogListProblemSchema).max(catalogPageSize),
  total: z.number().int().nonnegative(),
  nextPage: z.number().int().nonnegative().nullable(),
});

export const catalogProblemDetailsResponseSchema = z.strictObject({
  problem: catalogProblemSchema,
  patterns: z.array(z.enum(mvpPatternNames)).max(3),
});

export type CatalogProblem = z.infer<typeof catalogProblemSchema>;
export type CatalogListProblem = z.infer<typeof catalogListProblemSchema>;
export type CatalogProgress = z.infer<typeof catalogProgressSchema>;
export type CatalogListQuery = z.infer<typeof catalogListQuerySchema>;
export type CatalogResponse = z.infer<typeof catalogResponseSchema>;
export type CatalogProblemDetailsResponse = z.infer<typeof catalogProblemDetailsResponseSchema>;

export const catalogReviewStatusSchema = z.enum(["DRAFT", "APPROVED", "REJECTED"]);

export const catalogProblemInputSchema = catalogImportRowSchema;

export const catalogReviewProblemSchema = z.strictObject({
  id: z.string().uuid(),
  importBatchId: z.string().uuid(),
  leetcodeId: z.number().int().positive(),
  slug: z.string(),
  title: z.string(),
  difficulty: z.enum(["EASY", "MEDIUM", "HARD"]),
  url: z.string().url(),
  availability: z.enum(["AVAILABLE", "PAID_ONLY", "UNAVAILABLE"]),
  patterns: z.array(z.enum(mvpPatternNames)),
  reviewStatus: catalogReviewStatusSchema,
  published: z.boolean(),
  reviewedAt: z.string().datetime().nullable(),
  reviewedByUserProfileId: z.string().uuid().nullable(),
  publishedAt: z.string().datetime().nullable(),
  publishedByUserProfileId: z.string().uuid().nullable(),
});

export const catalogImportBatchReviewSchema = z.strictObject({
  id: z.string().uuid(),
  version: z.literal(1),
  source: catalogImportSourceSchema,
  createdAt: z.string().datetime(),
  createdByUserProfileId: z.string().uuid(),
  problems: z.array(catalogReviewProblemSchema),
});

export const catalogReviewDecisionRequestSchema = z.strictObject({
  decision: z.enum(["APPROVED", "REJECTED"]),
});

export const catalogReviewActionResponseSchema = z.strictObject({
  problemId: z.string().uuid(),
  reviewStatus: z.enum(["APPROVED", "REJECTED"]),
  reviewedAt: z.string().datetime(),
  reviewedByUserProfileId: z.string().uuid(),
});

export const catalogPublishResponseSchema = z.strictObject({
  batchId: z.string().uuid(),
  publishedCount: z.number().int().nonnegative(),
  publishedAt: z.string().datetime().nullable(),
  publishedByUserProfileId: z.string().uuid().nullable(),
});

export type CatalogProblemInput = z.infer<typeof catalogProblemInputSchema>;
export type CatalogReviewProblem = z.infer<typeof catalogReviewProblemSchema>;
export type CatalogImportBatchReview = z.infer<typeof catalogImportBatchReviewSchema>;
export type CatalogReviewDecision = z.infer<typeof catalogReviewDecisionRequestSchema>;
export type CatalogReviewActionResponse = z.infer<typeof catalogReviewActionResponseSchema>;
export type CatalogPublishResponse = z.infer<typeof catalogPublishResponseSchema>;

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone }).format();
    return true;
  } catch {
    return false;
  }
}

export const attemptTimerSeconds = 30 * 60;
export const startAttemptSchema = z.strictObject({ problemId: z.string().uuid() });
export const attemptOutcomeSchema = z.enum(["INDEPENDENT", "ASSISTED", "GAVE_UP", "INCOMPLETE"]);
export const reportAttemptSchema = z.strictObject({
  outcome: z.enum(["INDEPENDENT", "ASSISTED", "GAVE_UP"]),
});
export type ReportAttempt = z.infer<typeof reportAttemptSchema>;
export const assistanceSchema = z
  .strictObject({
    type: z.enum([
      "CLARIFICATION",
      "CONCEPTUAL_HINT",
      "DEBUGGING",
      "OPTIMIZATION",
      "SOLUTION_REVIEW",
    ]),
    hintLevel: z.number().int().positive().max(32767).nullable(),
  })
  .refine((value) => value.type === "CONCEPTUAL_HINT" || value.hintLevel === null, {
    message: "Guidance step applies only to conceptual hints.",
  });
export const redoNextActionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("REPEAT") }),
  z.strictObject({ type: z.literal("COMPLETE") }),
  z.strictObject({ type: z.literal("CUSTOM_DATE"), dueDate: z.iso.date() }),
  z.strictObject({
    type: z.literal("TRANSFER"),
    pattern: z.enum(mvpPatternNames),
    dueDate: z.iso.date().optional(),
  }),
]);
export function suggestedFollowUp(input: {
  outcome: "INDEPENDENT" | "ASSISTED" | "GAVE_UP" | "INCOMPLETE" | null;
  confidence: "CONFIDENT" | "SHAKY" | null;
  optimality: "OPTIMAL" | "SUBOPTIMAL" | "UNKNOWN" | null;
  followUpContext?: "TRANSFER" | "REPAIR" | undefined;
}): "TRANSFER" | "REPEAT" | "COMPLETE" {
  if (input.outcome === "GAVE_UP") return "REPEAT";
  if (input.outcome === "ASSISTED") return "TRANSFER";
  if (input.outcome !== "INDEPENDENT") return "COMPLETE";
  if (input.followUpContext === "TRANSFER") return "COMPLETE";
  return input.followUpContext === "REPAIR" ||
    input.confidence === "SHAKY" ||
    input.optimality === "SUBOPTIMAL"
    ? "TRANSFER"
    : "COMPLETE";
}

export const confirmAttemptSchema = z.strictObject({
  nextAction: redoNextActionSchema.optional(),
  outcome: z.enum(["INDEPENDENT", "ASSISTED", "GAVE_UP"]),
  confidence: z.enum(["CONFIDENT", "SHAKY"]).nullable().default(null),
  optimality: z.enum(["OPTIMAL", "SUBOPTIMAL", "UNKNOWN"]).nullable().default(null),
  assistance: z.array(assistanceSchema).max(5).default([]),
  timeSpentSeconds: z.number().int().nonnegative().max(2147483647).nullable().default(null),
  approach: z.string().trim().max(1000).nullable().default(null),
  notes: z.string().trim().max(5000).nullable().default(null),
  reproducedFromMemory: z.boolean().nullable().default(null),
  summary: attemptSummaryInputSchema.nullable().optional(),
});
export type ConfirmAttempt = z.infer<typeof confirmAttemptSchema>;
export const attemptAssessmentRequestSchema = z.strictObject({
  selection: providerSelectionSchema,
  apiKey: z.string().regex(/^[\x21-\x7e]{1,4096}$/),
  attemptId: z.uuid(),
  completedCode: z.string().max(16000).nullable().optional(),
  currentSummary: attemptSummaryInputSchema.nullable().optional(),
  currentDetails: confirmAttemptSchema
    .pick({
      confidence: true,
      optimality: true,
      assistance: true,
      timeSpentSeconds: true,
      approach: true,
      notes: true,
      reproducedFromMemory: true,
    })
    .optional(),
  tutorMessages: contextRequestSchema.shape.messages.unwrap().max(12).optional(),
});
export type AttemptAssessmentRequest = z.infer<typeof attemptAssessmentRequestSchema>;
export type Assistance = z.infer<typeof assistanceSchema>;
export function suggestedOutcome(assistance: Assistance[]): "GAVE_UP" | "ASSISTED" | null {
  if (assistance.some((event) => event.type === "SOLUTION_REVIEW")) return "GAVE_UP";
  if (assistance.some((event) => event.type !== "CLARIFICATION")) return "ASSISTED";
  return null;
}
export const reviewObligationSchema = z.strictObject({
  generatedDueDate: z.iso.date(),
  manualDueDate: z.iso.date().nullable(),
});
export type ReviewObligation = z.infer<typeof reviewObligationSchema>;
export const reviewOverrideSchema = z.strictObject({ manualDueDate: z.iso.date().nullable() });

export const attemptSchema = z.strictObject({
  followUpContext: z.enum(["TRANSFER", "REPAIR"]).optional(),
  nextAction: redoNextActionSchema.optional(),
  id: z.string().uuid(),
  patterns: z.array(z.enum(mvpPatternNames)).optional(),
  review: reviewObligationSchema.nullable().default(null),
  problem: catalogProblemSchema,
  type: z.enum(["FRESH", "REDO"]),
  practiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startedAt: z.string().datetime(),
  timerEndsAt: z.string().datetime().optional(),
  timerPausedAt: z.string().datetime().nullable().optional(),
  timerSkippedAt: z.string().datetime().nullable(),
  confirmedAt: z.string().datetime().nullable(),
  solutionReviewedAt: z.string().datetime().nullable(),
  outcome: attemptOutcomeSchema.nullable(),
  confidence: confirmAttemptSchema.shape.confidence,
  optimality: confirmAttemptSchema.shape.optimality,
  timeSpentSeconds: confirmAttemptSchema.shape.timeSpentSeconds,
  approach: confirmAttemptSchema.shape.approach,
  notes: confirmAttemptSchema.shape.notes,
  reproducedFromMemory: confirmAttemptSchema.shape.reproducedFromMemory,
  summary: attemptSummaryInputSchema
    .extend({ reviewedAt: z.string().datetime().nullable() })
    .nullable()
    .optional(),
  assistance: z.array(assistanceSchema),
});
export const activeAttemptResponseSchema = z.strictObject({ attempt: attemptSchema.nullable() });
export type Attempt = z.infer<typeof attemptSchema>;

export const attemptHistoryPageSize = 20;
export const attemptHistoryQuerySchema = z.strictObject({
  page: z.number().int().positive(),
  problemId: z.uuid().optional(),
  query: z.string().trim().max(200).optional(),
});
export type AttemptHistoryQuery = z.infer<typeof attemptHistoryQuerySchema>;
export const attemptHistoryResponseSchema = z.strictObject({
  attempts: z
    .array(
      attemptSchema.extend({
        confirmedAt: z.string().datetime(),
        outcome: attemptOutcomeSchema,
      }),
    )
    .max(attemptHistoryPageSize),
  page: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
});
export type AttemptHistoryResponse = z.infer<typeof attemptHistoryResponseSchema>;

const outcomeCountsSchema = z.strictObject({
  independent: z.number().int().nonnegative(),
  assisted: z.number().int().nonnegative(),
  gaveUp: z.number().int().nonnegative(),
});

const learningOutcomeCountsSchema = outcomeCountsSchema;

const assistanceCountsSchema = z.strictObject({
  clarification: z.number().int().nonnegative(),
  conceptualHint: z.number().int().nonnegative(),
  debugging: z.number().int().nonnegative(),
  optimization: z.number().int().nonnegative(),
  solutionReview: z.number().int().nonnegative(),
});

export const patternEvidenceSchema = z.strictObject({
  patternId: z.uuid(),
  patternName: z.enum(mvpPatternNames),
  problems: z
    .array(
      z.strictObject({
        id: z.uuid(),
        leetcodeId: z.number().int().positive(),
        title: z.string(),
        lastAttemptAt: z.string().datetime(),
        practiceDate: z.iso.date(),
      }),
    )
    .default([]),
  classification: z.enum([
    "UNTESTED",
    "INSUFFICIENT_EVIDENCE",
    "NEEDS_PRACTICE",
    "NO_CURRENT_WEAKNESS_SIGNAL",
  ]),
  fresh: z.strictObject({
    sampleCount: z.number().int().min(0).max(10),
    weightedTotal: z.number().nonnegative(),
    weightedWeakSignals: z.number().nonnegative(),
    outcomes: learningOutcomeCountsSchema,
  }),
  redo: z.strictObject({
    outcomes: outcomeCountsSchema,
    successRate: z.number().min(0).max(1).nullable(),
  }),
  assistance: assistanceCountsSchema,
  highestConceptualHintLevel: z.number().int().min(1).max(32767).nullable(),
  optimality: z.strictObject({
    optimal: z.number().int().nonnegative(),
    suboptimal: z.number().int().nonnegative(),
    unknownOrOmitted: z.number().int().nonnegative(),
  }),
  lastPracticed: z.iso.date().nullable(),
  stale: z.boolean(),
  recentExposureShare: z.number().min(0).max(1).nullable(),
  overconcentrated: z.boolean(),
});

export const patternEvidenceResponseSchema = z.strictObject({
  asOfPracticeDate: z.iso.date(),
  summary: z.strictObject({
    freshOutcomes: learningOutcomeCountsSchema,
    redo: z.strictObject({
      outcomes: outcomeCountsSchema,
      successRate: z.number().min(0).max(1).nullable(),
    }),
    assistance: assistanceCountsSchema,
    optimality: z.strictObject({
      optimal: z.number().int().nonnegative(),
      suboptimal: z.number().int().nonnegative(),
      unknownOrOmitted: z.number().int().nonnegative(),
    }),
    reviewWork: z.strictObject({
      overdueExactRedos: z.number().int().nonnegative(),
      overdueTransfers: z.number().int().nonnegative(),
      dueTodayExactRedos: z.number().int().nonnegative(),
      dueTodayTransfers: z.number().int().nonnegative(),
      overdueItems: z.array(
        z.discriminatedUnion("type", [
          z.strictObject({
            type: z.literal("EXACT_REDO"),
            sourceAttemptId: z.uuid(),
            dueDate: z.iso.date(),
            daysOverdue: z.number().int().positive(),
            problem: catalogProblemSchema.pick({
              leetcodeId: true,
              title: true,
              url: true,
            }),
          }),
          z.strictObject({
            type: z.literal("TRANSFER"),
            transferId: z.uuid(),
            sourceAttemptId: z.uuid(),
            dueDate: z.iso.date(),
            daysOverdue: z.number().int().positive(),
            patternName: z.enum(mvpPatternNames),
            sourceProblemTitle: z.string().min(1).max(255),
          }),
        ]),
      ),
    }),
  }),
  patterns: z.array(patternEvidenceSchema),
});
export type PatternEvidence = z.infer<typeof patternEvidenceSchema>;
export type PatternEvidenceResponse = z.infer<typeof patternEvidenceResponseSchema>;

export const dailyPlanSchema = z
  .strictObject({
    practiceDate: z.iso.date(),
    target: z.number().int().min(1).max(20),
    items: z
      .array(
        z.strictObject({
          id: z.string().uuid(),
          problem: catalogProblemSchema,
          kind: z.enum(["DIAGNOSTIC", "FRESH", "REDO", "TRANSFER"]),
          explanation: z.string(),
          status: z.enum(["PENDING", "ACTIVE", "FINISHED"]),
        }),
      )
      .max(20),
  })
  .refine((plan) => plan.items.length <= plan.target);
export type DailyPlan = z.infer<typeof dailyPlanSchema>;

export const dailyCompletionStateSchema = z.enum(["ACTIVE", "FULFILLED", "NEUTRAL"]);
export const dailyCompletionNeutralReasonSchema = z.enum([
  "NO_PRACTICE_AVAILABLE",
  "BOUNDARY_CHANGE",
]);
export const streakCalendarQuerySchema = z.strictObject({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
});
export const streakCalendarResponseSchema = z.strictObject({
  asOfPracticeDate: z.iso.date(),
  currentStreak: z.number().int().nonnegative(),
  trackingStartDate: z.iso.date().nullable(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  days: z.array(
    z.strictObject({
      date: z.iso.date(),
      status: z.enum([
        "COMPLETED",
        "MISSED",
        "PARTIAL",
        "CURRENT",
        "FUTURE",
        "NEUTRAL",
        "UNTRACKED",
      ]),
      isCurrent: z.boolean(),
      requiredCount: z.number().int().min(0).max(20).nullable(),
      completedCount: z.number().int().nonnegative().nullable(),
      neutralReason: dailyCompletionNeutralReasonSchema.nullable(),
    }),
  ),
});
export type DailyCompletionState = z.infer<typeof dailyCompletionStateSchema>;
export type DailyCompletionNeutralReason = z.infer<typeof dailyCompletionNeutralReasonSchema>;
export type StreakCalendarResponse = z.infer<typeof streakCalendarResponseSchema>;

export const planningRecommendationSchema = z.strictObject({
  version: z.literal(1),
  planningStateId: z.string().regex(/^[a-f0-9]{64}$/),
  freshProblemIds: z.array(z.string().uuid()).max(20),
});
export type PlanningRecommendation = z.infer<typeof planningRecommendationSchema>;

export const extraPracticeRecommendationSchema = z.strictObject({
  version: z.literal(1),
  planningStateId: z.string().regex(/^[a-f0-9]{64}$/),
  problemId: z.string().uuid(),
});
export type ExtraPracticeRecommendation = z.infer<typeof extraPracticeRecommendationSchema>;

export const integratedPlanningRequestSchema = z.strictObject({
  selection: providerSelectionSchema,
  apiKey: z.string().regex(/^[\x21-\x7e]{1,4096}$/),
});
export type IntegratedPlanningRequest = z.infer<typeof integratedPlanningRequestSchema>;

export const savedDailyPlanResponseSchema = z.strictObject({ plan: dailyPlanSchema.nullable() });
export const planningPreviewSchema = z.strictObject({
  recommendation: planningRecommendationSchema,
  problems: z
    .array(
      z.strictObject({
        id: z.string().uuid(),
        leetcodeId: z.number().int().positive(),
        title: z.string().max(255),
        url: z.string().url().max(500),
        difficulty: z.enum(["EASY", "MEDIUM", "HARD"]),
        availability: z.enum(["AVAILABLE", "PAID_ONLY", "UNAVAILABLE"]),
      }),
    )
    .max(20),
});
export type PlanningPreview = z.infer<typeof planningPreviewSchema>;
