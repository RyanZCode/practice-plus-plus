import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import {
  mvpPatternNames,
  refreshHomeSchema,
  refreshSessionSchema,
} from "@practice-plus-plus/contracts";
import pino from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../application/app.js";
import type { PrismaClient } from "../../shared/generated/prisma/client.js";
import type { ProviderRequest } from "../../shared/providers.js";
import { aggregatePatternEvidence } from "../analytics/analytics.js";
import { matchRefreshQuestions } from "./refreshCoach.js";

const account = randomUUID();
const otherAccount = randomUUID();
const patterns = mvpPatternNames.map((name) => ({
  id: randomUUID(),
  name,
}));
const problems = patterns.map((pattern, index) => ({
  id: randomUUID(),
  leetcodeId: index + 1,
  title: `Question ${index + 1}`,
  url: `https://leetcode.com/problems/question-${index + 1}/`,
  pattern,
}));
const credentials = {
  selection: { providerId: "openai", model: "test-model" },
  apiKey: "test-key",
};
const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  }
});

async function setup(replies: unknown[] = []) {
  type Question = {
    position: number;
    problemId: string;
    problem: Omit<(typeof problems)[number], "pattern">;
    pattern: (typeof patterns)[number];
    revision: number;
    result: string | null;
    feedback: string | null;
    followUp: string | null;
    followUpKind: string | null;
    reviewedAt: Date | null;
  };
  type Session = {
    id: string;
    userProfileId: string;
    mode: string;
    completedAt: Date | null;
    canceledAt: Date | null;
    questions: Question[];
  };
  const sessions: Session[] = [];
  const client = {
    $queryRaw: vi.fn(),
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(client),
    pattern: { findMany: async () => patterns },
    practiceSettings: { findUnique: async () => ({ allowPremiumProblems: false }) },
    dailyPlan: { findUnique: async () => null },
    problem: {
      findMany: async () =>
        problems.map(({ pattern, ...row }) => ({
          ...row,
          problemPatterns: [{ patternId: pattern.id }],
          refreshQuestions: [],
        })),
    },
    refreshSession: {
      findFirst: async ({ where }: { where: Partial<Session> }) =>
        sessions.find((session) =>
          Object.entries(where).every(([key, value]) => session[key as keyof Session] === value),
        ) ?? null,
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) =>
        sessions.find(({ id }) => id === where.id)!,
      update: vi.fn(({ where, data }: { where: { id: string }; data: Partial<Session> }) =>
        Object.assign(
          sessions.find(({ id }) => id === where.id)!,
          data,
        ),
      ),
      create: async ({
        data,
      }: {
        data: {
          mode: string;
          userProfileId: string;
          questions: { create: Pick<Question, "problemId" | "position">[] };
        };
      }) => {
        const session = {
          id: randomUUID(),
          userProfileId: data.userProfileId,
          mode: data.mode,
          completedAt: null,
          canceledAt: null,
          questions: data.questions.create.map(({ problemId, position }) => {
            const { pattern, ...problem } = problems.find(({ id }) => id === problemId)!;
            return {
              position,
              problemId,
              pattern,
              problem,
              followUp: null,
              followUpKind: null,
              result: null,
              feedback: null,
              reviewedAt: null,
              revision: 0,
            };
          }),
        };
        sessions.unshift(session);
        return session;
      },
    },
    refreshQuestion: {
      updateMany: vi.fn().mockImplementation(async ({ where, data }) => {
        const session = sessions.find(({ id }) => id === where.sessionId);
        const question = session?.questions[where.position as number];
        if (
          !question ||
          session?.canceledAt !== null ||
          question.revision !== where.revision ||
          question.result !== null
        ) {
          return { count: 0 };
        }
        Object.assign(question, data, { revision: question.revision + 1 });
        return { count: 1 };
      }),
    },
  };
  const calls: ProviderRequest[] = [];
  const server = createServer(
    createApp({
      authentication: {
        verifier: { verify: async (token) => ({ subject: token }) },
        profileStore: {
          resolveByAuthSubject: async (id) => ({
            id,
            authSubject: id,
            role: "USER",
            createdAt: new Date(),
            updatedAt: new Date(),
          }),
        },
        refresh: {
          client: client as unknown as PrismaClient,
          analytics: {
            patternEvidence: async () => aggregatePatternEvidence(patterns, [], "2026-12-07"),
          },
          provider: {
            async *streamText(input) {
              calls.push(input);
              yield JSON.stringify(replies.shift());
            },
          },
        },
      },
      logger: pino({ level: "silent" }),
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test address");
  const url = `http://127.0.0.1:${address.port}`;
  function request(path: string, body?: unknown, user: string | null = account) {
    return fetch(url + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(user === null ? {} : { authorization: `Bearer ${user}` }),
        "content-type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  function send(path = "", body?: unknown, user: string | null = account) {
    return request(path ? `/ai/refresh${path}` : "/refresh", body, user);
  }
  return { send, request, client, calls, sessions };
}

describe("Pattern Refresh", () => {
  it("cancels a partial refresh while retaining results and exposure, and allows a new session", async () => {
    const { send, request, sessions, calls } = await setup([
      { status: "INDEPENDENT", feedback: "That approach works." },
      { status: "FOLLOW_UP", kind: "NUDGE", question: "What information should you keep?" },
    ]);
    const start = { ...credentials, mode: "FULL" };
    const session = refreshSessionSchema.parse(await (await send("/start", start)).json());
    const actionPath = `/${session.id}`;
    const cancelPath = `/refresh/${session.id}/cancel`;
    const next = refreshSessionSchema.parse(
      await (
        await send(actionPath, {
          ...credentials,
          action: "ANSWER",
          problemId: session.current!.problem.id,
          revision: 0,
          answer: "Use a lookup table.",
        })
      ).json(),
    );
    await send(actionPath, {
      ...credentials,
      action: "NUDGE",
      problemId: next.current!.problem.id,
      revision: 0,
    });
    expect((await request(cancelPath, {}, otherAccount)).status).toBe(404);
    const canceled = refreshSessionSchema.parse(await (await request(cancelPath, {})).json());
    expect(canceled).toMatchObject({ canceled: true, current: null, completed: next.completed });
    expect(refreshSessionSchema.parse(await (await request(cancelPath, {})).json())).toEqual(
      canceled,
    );
    expect(refreshHomeSchema.parse(await (await send()).json()).session).toEqual(canceled);
    expect(
      (
        await send(actionPath, {
          ...credentials,
          action: "REVEAL",
          problemId: next.current!.problem.id,
          revision: 1,
        })
      ).status,
    ).toBe(409);
    expect(calls).toHaveLength(2);
    const replacement = refreshSessionSchema.parse(await (await send("/start", start)).json());
    expect(replacement.id).not.toBe(session.id);
    const history = sessions.find(({ id }) => id === session.id)!;
    expect(history.questions[0]).toMatchObject({
      feedback: "That approach works.",
      result: "INDEPENDENT",
      reviewedAt: expect.any(Date),
    });
    expect(history.questions[1]).toMatchObject({
      followUp: "What information should you keep?",
      reviewedAt: expect.any(Date),
      result: null,
    });
    expect(history.questions[2]?.reviewedAt).toBeNull();
  });
  it("lets users load saved progress after reaching the AI request limit", async () => {
    const { send, request } = await setup();
    const input = { ...credentials, mode: "FULL" };
    const started = refreshSessionSchema.parse(await (await send("/start", input)).json());
    for (let count = 0; count < 29; count++) {
      expect((await request("/ai/providers")).status).toBe(200);
    }
    expect((await send("/start", input)).status).toBe(429);
    const saved = await send();
    expect(saved.status).toBe(200);
    expect(refreshHomeSchema.parse(await saved.json()).session).toEqual(started);
    expect((await send("", undefined, null)).status).toBe(401);
    expect((await request(`/refresh/${started.id}/cancel`, {})).status).toBe(200);
  });
  it("uses distinct questions even when a pattern has only a shared problem", () => {
    expect(
      matchRefreshQuestions(
        ["flexible", "limited"],
        [
          { id: "shared", patternIds: ["flexible", "limited"] },
          { id: "alternative", patternIds: ["flexible"] },
        ],
      ),
    ).toEqual([
      { problemId: "shared", patternId: "limited" },
      { problemId: "alternative", patternId: "flexible" },
    ]);
  });

  it("starts Full Refresh with one question for every pattern and hides upcoming assignments", async () => {
    const { send } = await setup();
    const response = await send("/start", { ...credentials, mode: "FULL" });
    expect(response.status).toBe(201);
    const session = refreshSessionSchema.parse(await response.json());
    expect(session.total).toBe(16);
    expect(session.completed).toEqual([]);
    expect(session.current?.problem.id).toBeDefined();
    expect(JSON.stringify(session.current)).not.toContain("pattern");
    expect(refreshHomeSchema.parse(await (await send()).json()).session).toEqual(session);
    expect(
      refreshHomeSchema.parse(await (await send("", undefined, otherAccount)).json()).session,
    ).toBeNull();
  });

  it("resumes a selected question after a nudge and saves the result without saving the answer", async () => {
    const { send, client } = await setup([
      { status: "FOLLOW_UP", kind: "NUDGE", question: "What changes after each step?" },
      { status: "INDEPENDENT", feedback: "That approach handles each input in one pass." },
    ]);
    const initial = refreshSessionSchema.parse(
      await (
        await send("/start", {
          ...credentials,
          mode: "QUICK_CUSTOM",
          patternIds: [patterns[0]!.id],
        })
      ).json(),
    );
    expect(initial.total).toBe(1);
    const path = `/${initial.id}`;
    const problemId = initial.current!.problem.id;
    const nudge = { ...credentials, action: "NUDGE", problemId, revision: 0 };
    expect((await send(path, nudge, otherAccount)).status).toBe(404);
    const updated = refreshSessionSchema.parse(await (await send(path, nudge)).json());
    expect(updated.current?.followUp?.kind).toBe("NUDGE");
    expect(refreshHomeSchema.parse(await (await send()).json()).session).toEqual(updated);
    expect((await send(path, nudge)).status).toBe(409);
    const answer = "This describes the approach from the learner.";
    const finished = refreshSessionSchema.parse(
      await (
        await send(path, {
          ...credentials,
          action: "ANSWER",
          problemId,
          revision: 1,
          answer,
        })
      ).json(),
    );
    expect(finished.current).toBeNull();
    expect(finished.completed[0]?.result.status).toBe("NUDGED");
    expect(client.refreshSession.update).toHaveBeenCalledOnce();
    expect(
      (
        await send(`/${initial.id}`, {
          action: "SKIP",
          problemId,
          revision: 1,
        })
      ).status,
    ).toBe(409);
    expect(JSON.stringify(client.refreshQuestion.updateMany.mock.calls)).not.toContain(answer);
  });

  it("accepts only eligible AI picks and sends the pattern evidence to the provider", async () => {
    const { send, calls } = await setup([
      { patterns: [{ id: randomUUID(), name: "Unknown" }, ...patterns.slice(1, 3)] },
      { patterns: patterns.slice(0, 3) },
    ]);
    const input = { ...credentials, mode: "QUICK_AI" };
    expect((await send("/start", input)).status).toBe(502);
    const session = refreshSessionSchema.parse(await (await send("/start", input)).json());
    expect(session.total).toBe(3);
    expect(calls[1]?.messages[1]?.content).toContain("UNTESTED");
  });
});
