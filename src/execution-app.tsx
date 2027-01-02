// Adapted from BB Workflows (BB 0.52.0), app.tsx. See LICENSES/BB-WORKFLOWS.txt and NOTICE.
import { useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import {
  experimental_CollapsibleStackCard as CollapsibleStackCard,
  experimental_useAppPanel,
  experimental_useRpcMutation,
  experimental_useRpcQuery,
  useBbNavigate,
  useComposer,
  type ExperimentalThreadActionTabProps,
  type PluginMessageDirectiveProps,
} from "@get-bb/plugin-sdk/app";
import { ActivityRowIcon, ActivityRowText } from "../components/ui/activity-row.tsx";
import type { ActivityRowState } from "../components/ui/activity-row-styles.ts";
import { Icon } from "../components/ui/icon.tsx";
import { closeoutContract, type CloseoutRow } from "./closeout.ts";
import {
  directiveHandoffId, loopRunTabId, loopUiRpcContract, panelHandoffId, type LoopDeliveryView, type LoopRunView,
} from "./ui-contract.ts";

const buttonClass = "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs hover:bg-accent focus-visible:outline";
const reasonLabels: Record<CloseoutRow["reason"], string> = {
  decision: "Decision pending",
  "archive-settling": "Archive confirmed, settling the checkout",
  inspection: "Inspection required",
  "archive-hold": "Holding for archive",
  "submission-unproven": "Worker attachment unverified",
  "launch-rejected": "Worker launch rejected",
  "owner-stopped": "Stopped by you",
  "baseline-adopted": "Baseline adopted, awaiting resume",
  "baseline-awaiting-clearance": "Baseline adopted, awaiting clearance",
  delivery: "Checkout held for delivery",
  preparation: "Held for plan preparation",
};

type Outcome = NonNullable<LoopRunView["outcome"]>;

// Short labels for what a checker or worker concluded, by the phase that produced it.
function outcomeLabel(phase: string, outcome: Outcome) {
  if (outcome === "escalate") return "Needs owner attention";
  if (outcome === "iterate") return phase === "Review" || phase === "Verify" ? "Changes requested" : "Needs another pass";
  return { Review: "Plan accepted", Revise: "Plan revised", Apply: "Implementation ready", Verify: "Checks passed", Archive: "Archive requested" }[phase] ?? "Done";
}

const cancellationLabels: Record<NonNullable<LoopRunView["cancellation"]>, string> = {
  requested: "Worker stop requested",
  acknowledged: "BB acknowledged the stop request",
  uncertain: "BB stop acknowledgement unavailable.",
};

const decisionLabels = {
  unanswered: "Awaiting an answer",
  presented: "Form requested",
  interrupted: "Interaction interrupted",
  received: "Response received",
  answered: "Answered, awaiting resume",
  reserved: "Reserved, awaiting clearance",
  delivered: "Answer delivered",
};

const blockerLabels: Record<NonNullable<LoopRunView["blocker"]>, string> = {
  "native-review": "OpenSpec review blocked",
  "native-archive": "OpenSpec archive blocked",
  decision: "Decision requested",
  revision: "Plan revision required",
  permission: "BB permission blocked",
  "checker-progress": "Checker stopped",
};

function launchLabel(run: LoopRunView) {
  switch (run.launch) {
    case "waiting": return "Reserved · waiting for a worker";
    case "blocked": return run.phase === "Revise" ? "Revision blocked before launch" : "Launch blocked before dispatch";
    case "rejected": return "Launch rejected";
    case "uncertain": return "Worker attachment unverified";
    default: return null;
  }
}

const launchActions = {
  blocked: "Parent needs to review the launch. No worker started.",
  rejected: "BB rejected the launch before creating a worker. The parent decides what happens next.",
  uncertain: "Loop could not verify that a worker attached. The parent needs to inspect the delivery.",
} as const;

const stateLabels: Partial<Record<LoopRunView["state"], string>> = {
  queued: "Queued", attached: "Starting", running: "Running", cancelling: "Stopping",
  failed: "Failed", interrupted: "Interrupted", cancelled: "Cancelled", deleted: "Worker deleted", archived: "Worker archived",
};

// A bare BB completion is not a result. Only a saved typed outcome says what happened.
function rowLabel(run: LoopRunView, outcome: string | null) {
  const launch = launchLabel(run);
  if (launch) return launch;
  if (run.state === "completed") return outcome ??
    (run.phase === "Archive" ? "Worker finished" : "Finished · result not accepted yet");
  return stateLabels[run.state] ?? run.state;
}

type Tone = "good" | "bad" | "muted" | "warn";
function rowTone(run: LoopRunView): Tone {
  if (run.state === "failed") return "bad";
  if (run.blocker || run.outcome === "escalate" || (run.launch && run.launch !== "waiting")) return "warn";
  if (run.state === "rejected") return "bad";
  if (run.state === "completed" && run.outcome === "next") return "good";
  return "muted";
}

const toneClass: Record<Tone, string> = {
  good: "bg-success/10 text-success",
  bad: "bg-destructive/10 text-destructive-text",
  warn: "bg-warning/10 text-warning-text",
  muted: "bg-surface-recessed text-muted-foreground",
};

function activityState(run: LoopRunView): ActivityRowState {
  if (run.state === "failed" || run.state === "rejected") return "failed";
  if (run.state === "completed") return "completed";
  return run.active && run.state === "running" ? "active" : "muted";
}

function formatDuration(startedAt: number, finishedAt: number) {
  const totalSeconds = Math.max(0, Math.round((finishedAt - startedAt) / 1_000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return [hours > 0 ? `${hours}h` : null, `${minutes}m`, `${seconds}s`].filter(Boolean).join(" ");
}

// Show time only from an observed start, and stop at the observed finish.
function RunDuration({ run }: { run: LoopRunView }) {
  const [now, setNow] = useState(() => Date.now());
  const ticking = run.startedAt !== null && run.finishedAt === null &&
    ((run.state === "running" && run.active) || run.state === "cancelling");
  useEffect(() => {
    if (!ticking) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, [ticking]);
  if (run.startedAt === null || (!ticking && run.finishedAt === null)) return null;
  return <span className="shrink-0 text-2xs tabular-nums text-subtle-foreground"
    title="Elapsed time since the BB turn started">{formatDuration(run.startedAt, run.finishedAt ?? now)}</span>;
}

type Scope = { threadId: string; handoffId: string };

function useOpenDelivery(handoffId: string, change: string) {
  const panel = experimental_useAppPanel();
  const [unavailable, setUnavailable] = useState(false);
  function open() {
    setUnavailable(!panel.openTab({
      tab: { id: loopRunTabId, context: { kind: "thread" }, availability: "action" },
      title: `Loop · ${change}`,
      params: { handoffId },
    }));
  }
  return { open, unavailable };
}

function OpenChange({ row, threadId }: { row: CloseoutRow; threadId: string }) {
  const { open, unavailable } = useOpenDelivery(row.id, row.change);
  return <li>
    <div className="flex items-center justify-between gap-2">
      <span className="min-w-0 break-words"><strong>{row.change}</strong> · {reasonLabels[row.reason]}</span>
      {row.kind === "handoff" && <button type="button" className={buttonClass} onClick={open}
        aria-label={`Open delivery ${row.change}`}>Open <Icon name="ArrowRight" className="size-3" aria-hidden /></button>}
    </div>
    {unavailable && <><p role="status">Side panel unavailable. Showing progress here.</p>
      <Delivery threadId={threadId} handoffId={row.id} embedded /></>}
  </li>;
}

// BB can reuse a fresh cached result after a missed invalidation. Check it
// once on remount without duplicating an initial read already in flight.
function useRefreshOnMount(query: { data?: unknown; isFetching: boolean; refetch(): Promise<void> }) {
  useEffect(() => {
    if (query.data && !query.isFetching) void query.refetch();
  }, []);
}

function OpenChanges({ threadId }: { threadId: string }) {
  const query = experimental_useRpcQuery({ contract: closeoutContract, method: "closeout", input: { threadId } });
  useRefreshOnMount(query);
  const rows = query.data?.rows ?? [];
  if (!rows.length && !query.error) return null;
  return <CollapsibleStackCard label="OpenSpec Loop" icon="GitPullRequest"
    title={query.error ? "Could not refresh open changes" : rows.length === 1 ? "1 open change" : rows.length + " open changes"}
    isActive={rows.some(row => row.reason === "decision")}>
    {query.error && <p role="alert">Could not refresh open changes. Saved entries may be stale.</p>}
    <ul className="m-0 list-none space-y-1 p-0 text-sm">
      {rows.map(row => <OpenChange key={row.kind + row.id} row={row} threadId={threadId} />)}
    </ul>
  </CollapsibleStackCard>;
}

export function LoopProgressBanner() {
  const { scope } = useComposer();
  return scope.kind === "thread" ? <OpenChanges key={scope.threadId} threadId={scope.threadId} /> : null;
}

export function LoopPreview({ attributes, message }: PluginMessageDirectiveProps) {
  const handoffId = directiveHandoffId(attributes);
  return handoffId
    ? <Delivery key={`${message.threadId}:${handoffId}`} threadId={message.threadId} handoffId={handoffId} />
    : <p role="alert">OpenSpec Loop preview requires a valid handoff attribute.</p>;
}

export function LoopRunPanel({ threadId, params }: ExperimentalThreadActionTabProps) {
  const handoffId = panelHandoffId(params);
  return handoffId
    ? <Delivery key={`${threadId}:${handoffId}`} threadId={threadId} handoffId={handoffId} panel />
    : <p role="alert">Open a Loop delivery from its preview or progress card.</p>;
}

const continuationNotices: Partial<Record<LoopRunView["continuation"], string>> = {
  suspended: "Parent inspection required",
  revoked: "Delegation revoked",
  ended: "Delegation ended",
};

const dispositions = {
  pending: "",
  inspection: "Inspection required",
  "confirmed-archive": "Archive confirmed",
  "owner-closed": "Closed by owner",
  "owner-resolved": "Resolved by owner",
  "stale-released": "Stale claim released",
};

const progressLabels: Record<NonNullable<LoopDeliveryView["decision"]>, string> = {
  waiting: "Decision pending",
  presented: "Waiting for your decision",
  interrupted: "Interrupted · Ask the parent to check the decision",
  received: "Response received · The parent needs to review it",
  answered: "Decision answered",
  reserved: "Resuming · Awaiting clearance",
  delivered: "Answer delivered",
  blocked: "Blocked · Ask the parent to inspect the delivery",
};

// The view cannot see the composer, so it never points at a particular form.
function Answer() {
  const [expanded, setExpanded] = useState(false);
  return <>
    <button type="button" className={buttonClass + " border border-border"}
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>Answer</button>
    {expanded && <p role="status">Answer in the parent composer at the bottom of this conversation.
      If no decision form is there, ask the parent to check the delivery.</p>}
  </>;
}

// The message for the current row: who needs to act, and what the delivery waits for.
function Notice({ delivery, canGuide }: { delivery: LoopDeliveryView; canGuide: boolean }) {
  const { current, hold, disposition, decision, checkoutReleased } = delivery;
  const pending = disposition === "pending";
  const blocked = hold === "decision";
  const lines = [
    !pending && dispositions[disposition],
    pending && continuationNotices[current.continuation],
    pending && hold && hold !== "decision" && hold !== "delivery" && reasonLabels[hold],
    pending && !blocked && current.phase === "Archive" && current.state === "completed" && "Pending confirmation",
    disposition === "confirmed-archive" && !checkoutReleased && "Checkout held · settling the archive",
    checkoutReleased && "Checkout released",
  ].filter(Boolean);
  if (!lines.length && !decision) return null;
  return <div className="space-y-1 border-l-2 border-border pl-2.5">
    {lines.map(line => <p key={String(line)} className="font-medium">{line}</p>)}
    {decision && <p className={blocked ? "font-medium text-warning-text" : undefined}>{progressLabels[decision]}</p>}
    {pending && blocked && decision === "presented" && canGuide && <Answer />}
  </div>;
}

function StopWorker({ threadId, run, eligible, retain, refresh }: {
  threadId: string; run: LoopRunView; eligible: boolean; retain(run: LoopRunView): void; refresh(): Promise<void>;
}) {
  const stop = experimental_useRpcMutation({ contract: loopUiRpcContract, method: "loopStopRun" });
  type Target = "queued" | "running";
  const [notice, setNotice] = useState<{ text: string; refused?: Target }>();
  const sent = useRef<Target | "all" | null>(null);
  const { handoffId, workerId, runId, state } = run;
  const input = eligible && run.canStop && run.active && workerId && (state === "queued" || state === "running")
    ? { ownerThreadId: threadId, handoffId, workerId, runId, target: state } as const : null;
  async function submit() {
    if (!input || sent.current === "all" || sent.current === input.target) return;
    sent.current = "all";
    retain(run);
    setNotice({ text: "Requesting Stop…" });
    try {
      const result = await stop.mutate(input);
      if (result.cancellationRecorded === false) {
        sent.current = input.target;
        setNotice({ text: "This target is no longer eligible for panel Stop.", refused: input.target });
      } else setNotice({ text: "Cancellation recorded." });
    } catch {
      setNotice({ text: "Could not confirm the Stop request." });
    } finally {
      await refresh();
    }
  }
  if (notice && (!input || !notice.refused || notice.refused === input.target)) return <p role="status" className="text-muted-foreground">
    {notice.text} This panel shows saved state. For current evidence ask the parent to inspect the delivery.
  </p>;
  return input ?
    <button type="button" onClick={submit} className={buttonClass + " border border-border text-destructive-text"}>
      Stop worker
    </button> : null;
}

function AgentRow({ run, unavailable, extra }: { run: LoopRunView; unavailable: boolean; extra?: ReactNode }) {
  const navigate = useBbNavigate();
  const { workerId } = run;
  const linked = !unavailable && workerId && !run.workerDeleted && run.state !== "deleted";
  const activity = unavailable ? "muted" : activityState(run);
  const outcome = run.outcome && outcomeLabel(run.phase, run.outcome);
  const label = unavailable ? "Attempt status unavailable" : rowLabel(run, outcome);
  const tone = unavailable ? "muted" : rowTone(run);
  const summary = <>
    <ActivityRowIcon state={activity} name="Workflow" className="size-3.5 shrink-0" />
    <span className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
      <ActivityRowText state={activity} className="min-w-0 truncate no-underline" title={run.title}>
        {run.title}
      </ActivityRowText>
      {!unavailable && <RunDuration key={run.runId} run={run} />}
    </span>
    <span className={"shrink-0 rounded-full px-2 py-0.5 text-2xs font-medium " + toneClass[tone]}>{label}</span>
  </>;
  const note = run.launch ? run.launch !== "waiting" ? launchActions[run.launch] : null : run.diagnostic;
  return <li className="space-y-1 py-1">
    {linked
      ? <button type="button" className="flex w-full cursor-pointer items-center gap-2 rounded-md text-left hover:bg-accent focus-visible:outline"
          aria-label={`Open worker for ${run.title}`} onClick={() => navigate.toThread(workerId)}>{summary}</button>
      : <div className="flex items-center gap-2">{summary}</div>}
    <div className="space-y-0.5 pl-5 text-muted-foreground">
      {!unavailable && <>
        {outcome && outcome !== label && <p>{outcome}</p>}
        {run.from && <p>Returned from {run.from}</p>}
        {run.recheck && <p>Needs a fresh check</p>}
        {run.workerDeleted && run.state !== "deleted" && <p>Worker deleted</p>}
        {note && <p role="status">{note}</p>}
        {run.cancellation && <p>{cancellationLabels[run.cancellation]}</p>}
        {run.clearanceRefused && <p className="text-warning-text">Clearance refused</p>}
        {run.blocker && <p className="text-warning-text">{blockerLabels[run.blocker]}</p>}
        {run.decisionStates?.map((state, index) => <p key={index}>Decision {index + 1} · {decisionLabels[state]}</p>)}
      </>}
      {extra}
    </div>
  </li>;
}

type Lookup = Scope;
function useDelivery({ threadId, handoffId }: Lookup, cursor?: string) {
  const input = { ownerThreadId: threadId, handoffId, ...(cursor && { cursor }) };
  const enabled = loopUiRpcContract.loopDeliveryView.input.safeParse(input).success;
  const query = experimental_useRpcQuery({ contract: loopUiRpcContract, method: "loopDeliveryView", input, enabled });
  useRefreshOnMount(query);
  const data = query.data?.delivery;
  const delivery = enabled && data && data.current.handoffId === handoffId && data.history.every(row => row.handoffId === handoffId)
    ? data : null;
  return { delivery, fetching: query.isFetching, loading: enabled && !query.data && !query.error, error: !!query.error, refresh: query.refetch };
}

// Load pages beside the phase tree so loading or extending history never remounts its rows.
type Render = (rows: LoopRunView[], more: ReactNode, stale: ReadonlySet<string>) => ReactNode;
type Pages = Map<string, { delivery: LoopDeliveryView | null; loading: boolean; error: boolean } | null>;

function Pager({ lookup, cursor, rows, currentRunId, render }: {
  lookup: Lookup; cursor: string | null; rows: LoopRunView[]; currentRunId: string; render: Render;
}) {
  const [pages, setPages] = useState<Pages>(() => new Map());
  const merged = new Map(rows.map(run => [run.runId, run]));
  const stale = new Set<string>();
  const requested = new Set<string>();
  const alerts: ReactNode[] = [];
  let next = cursor;
  while (next && pages.has(next) && !requested.has(next)) {
    requested.add(next);
    const page = pages.get(next);
    if (!page || page.loading) {
      alerts.push(<p key="loading" aria-busy="true">Loading more attempts…</p>);
      break;
    }
    if (!page.delivery || page.delivery.incomplete) {
      alerts.push(<p key="incomplete" role="alert">Incomplete history. More attempts are unavailable.</p>);
      break;
    }
    if (page.error) alerts.push(<p key={next} role="alert">Could not refresh history. These attempts may be stale.</p>);
    for (const run of page.delivery.history) {
      if (merged.has(run.runId)) continue;
      merged.set(run.runId, run);
      // The first page may see a successor before this page refreshes.
      if (run.runId === page.delivery.current.runId && run.runId !== currentRunId &&
          (run.active || run.state === "running" || run.state === "cancelling")) stale.add(run.runId);
    }
    next = page.delivery.nextCursor;
  }
  const more = next && !pages.has(next) ? next : null;
  return <>
    {render([...merged.values()], <>
      {alerts}
      {more && <button type="button" className={buttonClass}
        onClick={() => setPages(previous => previous.has(more) ? previous : new Map(previous).set(more, null))}>
        Show more attempts
      </button>}
    </>, stale)}
    {[...requested].map(id => <Page key={id} lookup={lookup} cursor={id} setPages={setPages} />)}
  </>;
}

function Page({ lookup, cursor, setPages }: { lookup: Lookup; cursor: string; setPages: Dispatch<SetStateAction<Pages>> }) {
  const { delivery, loading, error } = useDelivery(lookup, cursor);
  useEffect(() => {
    setPages(previous => new Map(previous).set(cursor, { delivery, loading, error }));
  }, [cursor, delivery, loading, error, setPages]);
  return null;
}

const statusWords: Record<LoopDeliveryView["phases"][number]["status"], string> = {
  planned: "Planned", active: "In progress", blocked: "Needs attention", stopped: "Stopped",
  done: "Done", recheck: "Needs a fresh check",
};
const barClass: Record<LoopDeliveryView["phases"][number]["status"], string> = {
  planned: "bg-surface-recessed", active: "bg-primary", blocked: "bg-warning", stopped: "bg-muted-foreground/50",
  done: "bg-success", recheck: "bg-warning/50",
};

function Strip({ phases }: { phases: LoopDeliveryView["phases"] }) {
  return <ol aria-label="Delivery progress" className="m-0 grid list-none grid-cols-4 gap-1 p-0">
    {phases.map(({ phase, status }) => <li key={phase} className="min-w-0 space-y-1">
      <div aria-hidden className={"h-1.5 rounded-full " + barClass[status]} />
      <span className="block truncate text-2xs text-muted-foreground">{phase} · {statusWords[status]}</span>
    </li>)}
  </ol>;
}

// Completed sections collapse to their outcome. A person's own toggle survives live refresh.
function PhaseSection({ summary, runs, current, unavailable, actions, hasStopFeedback, notice, closing }: {
  summary: LoopDeliveryView["phases"][number]; runs: LoopRunView[]; current: LoopRunView;
  unavailable: ReadonlySet<string>; actions(run: LoopRunView): ReactNode;
  hasStopFeedback: boolean; notice: ReactNode; closing: boolean;
}) {
  const { phase, status, outcome, planned } = summary;
  const [manual, setManual] = useState<boolean>();
  const holdsCurrent = runs.some(run => run.runId === current.runId);
  // A closing delivery keeps its final disposition in view.
  const open = manual ?? (status === "active" || status === "blocked" || status === "stopped" ||
    hasStopFeedback || (closing && holdsCurrent));
  const detail = outcome && status !== "planned" ? outcomeLabel(phase, outcome) : null;
  return <details open={open} onToggle={event => { if (event.currentTarget.open !== open) setManual(event.currentTarget.open); }}
    className="rounded-md border border-border px-2 py-1">
    <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 font-medium">
      <span>{phase}</span>
      <span className="text-muted-foreground">{statusWords[status]}</span>
      {detail && <span className="font-normal text-muted-foreground">· {detail}</span>}
      {planned.length > 0 && <span className="font-normal text-subtle-foreground">· {planned.join(" → ")}</span>}
    </summary>
    <ul className="m-0 list-none space-y-0.5 p-0">
      {runs.map(run => <AgentRow key={run.runId} run={run} unavailable={unavailable.has(run.runId)} extra={actions(run)} />)}
    </ul>
    {holdsCurrent && notice}
  </details>;
}

function Delivery({ threadId, handoffId, panel = false, embedded = false }: Scope & { panel?: boolean; embedded?: boolean }) {
  const lookup = { threadId, handoffId };
  const { delivery, loading, error, fetching, refresh } = useDelivery(lookup);
  const { open, unavailable } = useOpenDelivery(handoffId, delivery?.current.change ?? "");
  const [stopTargets, setStopTargets] = useState<LoopRunView[]>([]);
  function retain(run: LoopRunView) {
    setStopTargets(previous => previous.some(row => row.runId === run.runId) ? previous :
      [...previous, { ...run, active: false, canStop: false }]);
  }
  return <section aria-label={panel ? "OpenSpec Loop delivery details" : embedded ? "Open delivery progress" : "OpenSpec Loop preview"}
    className={panel ? "h-full space-y-3 overflow-y-auto p-4 text-xs" : "my-2 space-y-3 rounded-lg border border-border bg-popover p-3 text-xs"}>
    {unavailable && <p role="status">Side panel unavailable. Showing progress here.</p>}
    {error && <p role="alert">Could not refresh Loop delivery. Saved details may be stale.</p>}
    {loading ? <p aria-busy="true">Loading Loop delivery…</p> : delivery ? <>
      <p className="font-medium">{delivery.current.change}</p>
      <Strip phases={delivery.phases} />
      <Pager lookup={lookup} cursor={delivery.nextCursor} rows={delivery.history} currentRunId={delivery.current.runId}
        render={(rows, more, stale) => {
        const { current } = delivery;
        // Keep exact Stop feedback mounted when the attempt leaves the loaded
        // pages. Its status comes from history once that page arrives.
        const runs = new Map(rows.map(run => [run.runId, run]));
        const unavailableRuns = new Set(stale);
        if (!delivery.incomplete) {
          for (const run of stopTargets) {
            if (run.runId === current.runId || runs.has(run.runId)) continue;
            runs.set(run.runId, run);
            unavailableRuns.add(run.runId);
          }
        }
        runs.set(current.runId, current);
        function actions(run: LoopRunView) {
          const currentRow = run.runId === current.runId;
          const tracked = stopTargets.some(target => target.runId === run.runId);
          return panel && (currentRow || tracked) && <StopWorker threadId={threadId} run={run}
            eligible={currentRow && !error} retain={retain} refresh={refresh} />;
        }
        const notice = <Notice delivery={delivery} canGuide={!embedded && !error && !fetching && !delivery.incomplete} />;
        return <div className="space-y-2">
          {delivery.phases.map(summary => <PhaseSection key={summary.phase} summary={summary}
            runs={[...runs.values()].filter(run => run.heading === summary.phase)} current={current}
            unavailable={unavailableRuns} actions={actions}
            hasStopFeedback={stopTargets.some(run => run.heading === summary.phase)} notice={notice}
            closing={delivery.disposition !== "pending"} />)}
          {more}
        </div>;
      }} />
      {delivery.incomplete && <p role="alert">Incomplete history. Some attempts could not be ordered.</p>}
      {!panel && !embedded && <button type="button" className={buttonClass} onClick={open}>Open in right panel
        <Icon name="ArrowRight" className="size-3" aria-hidden /></button>}
    </> : !error && <p role="alert">Loop delivery unavailable in this thread.</p>}
  </section>;
}
