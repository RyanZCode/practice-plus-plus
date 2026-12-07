import { randomInt } from "node:crypto";
import {
  refreshActionSchema,
  refreshHomeSchema,
  refreshSessionSchema,
  refreshStartSchema,
  type RefreshResult,
  type RefreshSession,
} from "@practice-plus-plus/contracts";
import { Router, type RequestHandler } from "express";
import { HttpError } from "../../shared/errors.js";
import type { Prisma, PrismaClient } from "../../shared/generated/prisma/client.js";
import type { ProviderAdapter } from "../../shared/providers.js";
import { getApplicationProfile } from "../account/profile.js";
import type { AnalyticsStore } from "../analytics/analytics.js";
import { practiceDateFor } from "../daily-plan/dailyPlan.js";
import {
  chooseRefreshPatterns,
  coachRefreshQuestion,
  matchRefreshQuestions,
} from "./refreshCoach.js";

const patternSelect = { id: true, name: true } as const;
const problemSelect = { id: true, leetcodeId: true, title: true, url: true } as const;
const sessionInclude = {
  questions: {
    orderBy: { position: "asc" },
    include: { problem: { select: problemSelect }, pattern: { select: patternSelect } },
  },
} as const;
type StoredSession = Prisma.RefreshSessionGetPayload<{ include: typeof sessionInclude }>;

export interface RefreshOptions {
  client: PrismaClient;
  analytics: AnalyticsStore;
  provider: ProviderAdapter;
}

export function loadRefreshHome(client: PrismaClient): RequestHandler {
  return async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const userProfileId = getApplicationProfile(request).id;
    const [patterns, session] = await Promise.all([
      client.pattern.findMany({ select: patternSelect, orderBy: { name: "asc" } }),
      client.refreshSession.findFirst({
        where: { userProfileId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: sessionInclude,
      }),
    ]);
    response.json(
      refreshHomeSchema.parse({
        patterns,
        session: session === null ? null : presentSession(session),
      }),
    );
  };
}

export function cancelRefresh(client: PrismaClient): RequestHandler {
  return async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const id = refreshSessionSchema.shape.id.safeParse(request.params.id);
    if (!id.success) throw new HttpError(400, "Invalid refresh session.");
    const userProfileId = getApplicationProfile(request).id;
    const canceled = await client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM user_profiles WHERE id = ${userProfileId}::uuid FOR UPDATE`;
      const session = await tx.refreshSession.findFirst({
        where: { id: id.data, userProfileId },
        include: sessionInclude,
      });
      if (!session) throw new HttpError(404, "Refresh session not found.");
      if (session.canceledAt !== null) return session;
      if (session.completedAt !== null)
        throw new HttpError(409, "This refresh is already complete.");
      return tx.refreshSession.update({
        where: { id: session.id },
        data: { canceledAt: new Date() },
        include: sessionInclude,
      });
    });
    response.json(presentSession(canceled));
  };
}

export function createRefreshRouter({ client, analytics, provider }: RefreshOptions): Router {
  const router = Router();
  router.use((_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });
  router.post("/start", async (request, response) => {
    const parsed = refreshStartSchema.safeParse(request.body);
    if (!parsed.success) throw new HttpError(400, "Invalid pattern refresh request.");
    const userProfileId = getApplicationProfile(request).id;
    const input = parsed.data;
    const now = new Date();
    const active = await client.refreshSession.findFirst({
      where: { userProfileId, completedAt: null, canceledAt: null },
      include: sessionInclude,
    });
    if (active) {
      response.json(presentSession(active));
      return;
    }
    const patterns = await client.pattern.findMany({ select: patternSelect });
    if (patterns.length === 0) throw new HttpError(409, "There are no patterns to refresh yet.");
    let chosen = patterns.map(({ id }) => id);
    if (input.mode === "QUICK_CUSTOM") {
      const ids = new Set(chosen);
      if (input.patternIds.some((id) => !ids.has(id))) throw new HttpError(400, "Unknown pattern.");
      chosen = input.patternIds;
    } else if (input.mode === "QUICK_AI") {
      const [evidence, candidates] = await Promise.all([
        analytics.patternEvidence(userProfileId, now),
        loadCandidates(client, userProfileId, now),
      ]);
      const controller = new AbortController();
      const abort = () => controller.abort();
      if (response.destroyed) abort();
      response.once("close", abort);
      try {
        chosen = await chooseRefreshPatterns(
          provider,
          input,
          evidence,
          candidates,
          controller.signal,
        );
        controller.signal.throwIfAborted();
      } catch (error) {
        if (controller.signal.aborted) return;
        throw error;
      } finally {
        response.off("close", abort);
      }
    }
    const session = await client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM user_profiles WHERE id = ${userProfileId}::uuid FOR UPDATE`;
      const existing = await tx.refreshSession.findFirst({
        where: { userProfileId, completedAt: null, canceledAt: null },
        include: sessionInclude,
      });
      if (existing) return existing;
      const candidates = await loadCandidates(tx, userProfileId, new Date());
      const matches = matchRefreshQuestions(chosen, candidates);
      if (matches.length !== chosen.length) {
        throw new HttpError(
          409,
          "There are not enough eligible problems to give each selected pattern its own question.",
        );
      }
      for (let index = matches.length - 1; index > 0; index--) {
        const other = randomInt(index + 1);
        [matches[index], matches[other]] = [matches[other]!, matches[index]!];
      }
      return tx.refreshSession.create({
        data: {
          userProfileId,
          mode: input.mode,
          questions: { create: matches.map((match, position) => ({ ...match, position })) },
        },
        include: sessionInclude,
      });
    });
    response.status(201).json(presentSession(session));
  });

  router.post("/:id", async (request, response) => {
    const input = refreshActionSchema.safeParse(request.body);
    if (!input.success || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(request.params.id))
      throw new HttpError(400, "Invalid refresh answer.");
    const userProfileId = getApplicationProfile(request).id;
    const session = await client.refreshSession.findFirst({
      where: { id: request.params.id, userProfileId },
      include: sessionInclude,
    });
    if (!session) throw new HttpError(404, "Refresh session not found.");
    if (session.canceledAt !== null) throw new HttpError(409, "This refresh was canceled.");
    const question = session.questions.find(({ result }) => result === null);
    if (
      !question ||
      question.problemId !== input.data.problemId ||
      question.revision !== input.data.revision
    )
      throw new HttpError(409, "This question has changed. Reload Refresh to continue.");
    if (input.data.action === "NUDGE" && question.followUp !== null)
      throw new HttpError(409, "This question already has a follow-up.");
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (response.destroyed) abort();
    response.once("close", abort);
    try {
      const reply =
        input.data.action === "SKIP"
          ? { status: "SKIPPED" as const }
          : await coachRefreshQuestion(
              provider,
              input.data,
              { problem: question.problem, pattern: question.pattern, followUp: question.followUp },
              controller.signal,
            );
      controller.signal.throwIfAborted();
      const updated = await client.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM user_profiles WHERE id = ${userProfileId}::uuid FOR UPDATE`;
        const change = await tx.refreshQuestion.updateMany({
          where: {
            sessionId: session.id,
            position: question.position,
            revision: question.revision,
            result: null,
            session: { canceledAt: null },
          },
          data: {
            revision: { increment: 1 },
            ...(reply.status === "FOLLOW_UP"
              ? { followUp: reply.question, followUpKind: reply.kind, reviewedAt: new Date() }
              : {
                  result:
                    reply.status === "INDEPENDENT" && question.followUpKind === "NUDGE"
                      ? "NUDGED"
                      : reply.status,
                  ...("feedback" in reply
                    ? { feedback: reply.feedback, reviewedAt: new Date() }
                    : {}),
                }),
          },
        });
        if (change.count !== 1)
          throw new HttpError(409, "This question has changed. Reload Refresh to continue.");
        if (reply.status !== "FOLLOW_UP" && question.position === session.questions.length - 1) {
          await tx.refreshSession.update({
            where: { id: session.id },
            data: { completedAt: new Date() },
          });
        }
        return tx.refreshSession.findUniqueOrThrow({
          where: { id: session.id },
          include: sessionInclude,
        });
      });
      response.json(presentSession(updated));
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      response.off("close", abort);
    }
  });
  return router;
}

async function loadCandidates(client: Prisma.TransactionClient, userProfileId: string, now: Date) {
  const [settings, plan] = await Promise.all([
    client.practiceSettings.findUnique({
      where: { userProfileId },
      select: { allowPremiumProblems: true },
    }),
    client.dailyPlan.findUnique({
      where: { userProfileId },
      select: {
        practiceDate: true,
        timeZone: true,
        resetMinutes: true,
        items: { select: { problemId: true } },
      },
    }),
  ]);
  if (!settings) throw new HttpError(409, "Save practice settings before starting Refresh.");
  const reserved =
    plan && practiceDateFor(now, plan) === plan.practiceDate.toISOString().slice(0, 10)
      ? plan.items.map(({ problemId }) => problemId)
      : [];
  const rows = await client.problem.findMany({
    where: {
      published: true,
      availability: {
        in: settings.allowPremiumProblems ? ["AVAILABLE", "PAID_ONLY"] : ["AVAILABLE"],
      },
      id: { notIn: reserved },
      attempts: { none: { userProfileId, confirmedAt: null } },
    },
    select: {
      id: true,
      problemPatterns: { select: { patternId: true } },
      refreshQuestions: {
        where: { session: { userProfileId }, reviewedAt: { not: null } },
        take: 1,
        select: { position: true },
      },
    },
    orderBy: [{ difficulty: "asc" }, { leetcodeId: "asc" }],
  });
  return rows
    .sort((a, b) => a.refreshQuestions.length - b.refreshQuestions.length)
    .map(({ id, problemPatterns }) => ({
      id,
      patternIds: problemPatterns.map(({ patternId }) => patternId),
    }));
}

function presentSession(session: StoredSession): RefreshSession {
  const canceled = session.canceledAt !== null;
  const current = canceled ? undefined : session.questions.find(({ result }) => result === null);
  const completed = session.questions.flatMap(({ result, feedback, pattern }) => {
    if (result === null) return [];
    const detail: RefreshResult =
      result === "SKIPPED" ? { status: result } : { status: result, feedback: feedback! };
    return [{ pattern, result: detail }];
  });
  return refreshSessionSchema.parse({
    id: session.id,
    mode: session.mode,
    canceled,
    total: session.questions.length,
    completed,
    current: current
      ? {
          problem: current.problem,
          revision: current.revision,
          followUp:
            current.followUp && current.followUpKind
              ? { question: current.followUp, kind: current.followUpKind }
              : null,
        }
      : null,
  });
}
