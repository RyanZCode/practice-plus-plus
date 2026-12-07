import {
  refreshHomeSchema,
  refreshSessionSchema,
  type ReasoningEffort,
  type RefreshAction,
  type RefreshSession,
  type RefreshStart,
} from "@practice-plus-plus/contracts";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { availableOpenAiModel, openAiSelection } from "../../shared/aiSelection";
import { apiFetch } from "../../shared/apiFetch";
import { closeOnBackdropClick } from "../../shared/dialog";
import { LoadingStatus } from "../../shared/LoadingStatus";
import { useAuth } from "../auth/auth";
import { AiRateLimitError } from "../coach/coachApi";
import { useModelDiscovery } from "../settings/ModelDiscovery";

const resultLabels = {
  INDEPENDENT: "Found independently",
  NUDGED: "Found after a nudge",
  REVISIT: "Review again",
  SKIPPED: "Skipped",
};

export function PatternRefresh({
  apiUrl,
  token,
  userId,
  defaultModel,
  defaultReasoningEffort,
  onAiSetup,
}: {
  apiUrl: string;
  token: string;
  userId: string;
  defaultModel: string;
  defaultReasoningEffort: ReasoningEffort | null;
  onAiSetup: () => void;
}) {
  const { browserKey } = useAuth();
  const { models } = useModelDiscovery();
  const keyState = useSyncExternalStore(browserKey.subscribe, browserKey.getSnapshot);
  const model = availableOpenAiModel(defaultModel, models);
  const selection =
    keyState.hasKey && model ? openAiSelection(model, models, defaultReasoningEffort) : null;
  const controller = useRef<AbortController>(null);
  const cancelDialog = useRef<HTMLDialogElement>(null);
  const [patterns, setPatterns] = useState<{ id: string; name: string }[]>([]);
  const [savedSession, setSession] = useState<RefreshSession | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [choosing, setChoosing] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const root = apiUrl.replace(/\/$/, "");
  const session = savedSession?.canceled ? null : savedSession;
  const current = session?.current;
  const latest = session?.completed.at(-1);

  useEffect(() => {
    const request = new AbortController();
    void refreshRequest(`${root}/refresh`, token, request.signal)
      .then((value) => {
        const home = refreshHomeSchema.parse(value);
        setPatterns(home.patterns);
        setSession(home.session);
      })
      .catch((reason: unknown) => {
        if (!request.signal.aborted)
          setError(reason instanceof Error ? reason.message : "Could not load Refresh.");
      })
      .finally(() => {
        if (!request.signal.aborted) setBusy(false);
      });
    return () => {
      request.abort();
      controller.current?.abort();
    };
  }, [root, token, retry]);

  async function submit(path: string, body: RefreshStart | RefreshAction | Record<string, never>) {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError(undefined);
    try {
      const response = refreshSessionSchema.parse(
        await refreshRequest(root + path, token, request.signal, body),
      );
      setSession(response);
      if (response.canceled) {
        setChoosing(false);
        setPicked([]);
      }
      if (!response.current?.followUp || response.current.problem.id !== current?.problem.id) {
        setAnswer("");
      }
      setReviewing(
        "action" in body &&
          body.action !== "SKIP" &&
          response.completed.length > (session?.completed.length ?? 0),
      );
    } catch (reason) {
      if (!request.signal.aborted) {
        setError(reason instanceof Error ? reason.message : "Refresh could not be updated.");
      }
    } finally {
      if (!request.signal.aborted) setBusy(false);
      controller.current = null;
    }
  }

  function start(mode: RefreshStart["mode"]) {
    const apiKey = browserKey.getKey(userId);
    if (!selection || !apiKey) return;
    const credentials = { selection, apiKey };
    void submit(
      "/ai/refresh/start",
      mode === "QUICK_CUSTOM"
        ? { ...credentials, mode, patternIds: picked }
        : { ...credentials, mode },
    );
  }

  function act(action: RefreshAction["action"]) {
    if (!session || !current) return;
    const path = `/ai/refresh/${session.id}`;
    const problemId = current.problem.id;
    const revision = current.revision;
    if (action === "SKIP") {
      void submit(path, { action, problemId, revision });
      return;
    }
    const apiKey = browserKey.getKey(userId);
    if (!selection || !apiKey) return;
    const input = { selection, apiKey, problemId, revision };
    void submit(path, action === "ANSWER" ? { ...input, action, answer } : { ...input, action });
  }

  const aiReady = selection !== null;
  return (
    <section className="pattern-refresh" aria-labelledby="pattern-refresh-title">
      <header className="today-heading">
        <h2 id="pattern-refresh-title">Pattern Refresh</h2>
        {current ? (
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => cancelDialog.current?.showModal()}
          >
            Cancel refresh
          </button>
        ) : null}
      </header>
      <dialog
        ref={cancelDialog}
        className="attempt-dialog"
        aria-labelledby="cancel-refresh-heading"
        onClick={closeOnBackdropClick}
      >
        <h3 id="cancel-refresh-heading">Cancel this refresh?</h3>
        <p>
          This ends the session. The questions you already reviewed and their feedback stay saved.
        </p>
        <div className="account-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => cancelDialog.current?.close()}
          >
            Keep refreshing
          </button>
          <button
            type="button"
            className="danger-button"
            disabled={busy}
            onClick={() => {
              if (!session || !current) return;
              cancelDialog.current?.close();
              void submit(`/refresh/${session.id}/cancel`, {});
            }}
          >
            Cancel refresh
          </button>
        </div>
      </dialog>
      {error ? <p role="alert">{error}</p> : null}
      {!aiReady ? (
        <p>
          <button type="button" onClick={onAiSetup}>
            Set up AI
          </button>{" "}
          to use Pattern Refresh.
        </p>
      ) : null}
      {busy ? (
        <LoadingStatus>{session ? "Updating Refresh…" : "Preparing Refresh…"}</LoadingStatus>
      ) : null}
      {reviewing && latest ? (
        <section className="page-surface pattern-refresh-panel">
          <h3>{latest.pattern.name}</h3>
          <p>{resultLabels[latest.result.status]}</p>
          {"feedback" in latest.result ? <p>{latest.result.feedback}</p> : null}
          <div className="account-actions pattern-refresh-follow-up">
            <button type="button" onClick={() => setReviewing(false)}>
              {current ? "Next question" : "See recap"}
            </button>
          </div>
        </section>
      ) : current ? (
        <form
          className="page-surface pattern-refresh-panel pattern-refresh-form"
          onSubmit={(event) => {
            event.preventDefault();
            act("ANSWER");
          }}
        >
          <p>
            Question {(session?.completed.length ?? 0) + 1} of {session?.total}
          </p>
          <h3>
            <a href={current.problem.url} target="_blank" rel="noreferrer">
              {current.problem.leetcodeId}. {current.problem.title} ↗
            </a>
          </h3>
          <label>
            {current.followUp?.question ?? "How would you solve it? A few sentences are enough."}
            {current.followUp ? <small>Include your overall approach in your answer.</small> : null}
            <textarea
              value={answer}
              maxLength={2000}
              rows={4}
              onChange={(event) => setAnswer(event.target.value)}
              disabled={busy}
            />
          </label>
          <div className="account-actions">
            <button type="submit" disabled={!aiReady || busy || !answer.trim()}>
              Send approach
            </button>
            {current.followUp ? null : (
              <button
                type="button"
                className="secondary-button"
                disabled={!aiReady || busy}
                onClick={() => act("NUDGE")}
              >
                Get a nudge
              </button>
            )}
            <button
              type="button"
              className="secondary-button"
              disabled={!aiReady || busy}
              onClick={() => act("REVEAL")}
            >
              Show approach
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => act("SKIP")}
            >
              Skip
            </button>
          </div>
        </form>
      ) : session ? (
        <section className="page-surface pattern-refresh-panel">
          <h3>Refresh recap</h3>
          <ul>
            {session.completed.map(({ pattern, result }) => (
              <li key={pattern.id}>
                {"feedback" in result ? (
                  <details>
                    <summary>
                      <strong>{pattern.name}</strong> · {resultLabels[result.status]}
                    </summary>
                    <p>{result.feedback}</p>
                  </details>
                ) : (
                  <>
                    <strong>{pattern.name}</strong> · {resultLabels[result.status]}
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="account-actions">
            <button type="button" className="secondary-button" onClick={() => setSession(null)}>
              New refresh
            </button>
          </div>
        </section>
      ) : patterns.length > 0 ? (
        <div className="pattern-refresh-modes">
          <section className="page-surface pattern-refresh-panel">
            <h3>Full Refresh</h3>
            <p>Work through all {patterns.length} patterns. Pause anytime.</p>
            <button type="button" disabled={!aiReady || busy} onClick={() => start("FULL")}>
              Start Full Refresh
            </button>
          </section>
          <section className="page-surface pattern-refresh-panel">
            <h3>Quick Refresh</h3>
            <p>Walk through a few patterns in one sitting.</p>
            <div className="pattern-refresh-quick-actions">
              <button
                type="button"
                className="secondary-button"
                aria-expanded={choosing}
                disabled={busy}
                onClick={() => setChoosing(!choosing)}
              >
                Choose patterns
              </button>
              <button type="button" disabled={!aiReady || busy} onClick={() => start("QUICK_AI")}>
                Pick for me
              </button>
            </div>
            {choosing ? (
              <fieldset className="pattern-refresh-patterns">
                <legend>Patterns to revisit</legend>
                {patterns.map(({ id, name }) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={picked.includes(id)}
                      onChange={(event) =>
                        setPicked(
                          event.target.checked
                            ? [...picked, id]
                            : picked.filter((item) => item !== id),
                        )
                      }
                      disabled={busy}
                    />{" "}
                    {name}
                  </label>
                ))}
                <button
                  type="button"
                  disabled={!aiReady || busy || picked.length === 0}
                  onClick={() => start("QUICK_CUSTOM")}
                >
                  Start Quick Refresh
                </button>
              </fieldset>
            ) : null}
          </section>
        </div>
      ) : !busy && !error ? (
        <p>No patterns are available yet.</p>
      ) : null}
      {error ? (
        <div className="account-actions">
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => {
              setError(undefined);
              setBusy(true);
              setRetry(retry + 1);
            }}
          >
            Reload Refresh
          </button>
        </div>
      ) : null}
    </section>
  );
}

async function refreshRequest(
  url: string,
  token: string,
  signal: AbortSignal,
  body?: unknown,
): Promise<unknown> {
  const response = await apiFetch(url, {
    method: body === undefined ? "GET" : "POST",
    signal,
    cache: "no-store",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (response.status === 429) throw new AiRateLimitError(response.headers.get("Retry-After"));
  const data: unknown = await response.json();
  if (!response.ok) {
    throw new Error(
      typeof data === "object" && data !== null && "error" in data && typeof data.error === "string"
        ? data.error
        : "Could not update Pattern Refresh.",
    );
  }
  return data;
}
