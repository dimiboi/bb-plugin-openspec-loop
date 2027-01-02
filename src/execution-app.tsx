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
  if (outcome === "iterate") return phase === "Review" ? "Changes requested" :
    phase === "Verify" ? "Fix needed" : "Needs another pass";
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

const taskNames = {
  Review: "Review plan", Revise: "Revise plan", Apply: "Implement change",
  Repair: "Fix findings", Verify: "Check implementation", Archive: "Archive change",
};

const activeColor = "text-[color:var(--timeline-accent)]";
const doneColor = "text-success-foreground";
const tint = "bg-[color:color-mix(in_srgb,currentColor_8%,transparent)]";
const glyph = "size-3.5 shrink-0";
const taskRow = "flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5";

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
  return <time className="shrink-0 text-2xs tabular-nums"
    title="Elapsed time since the BB turn started">{formatDuration(run.startedAt, run.finishedAt ?? now)}</time>;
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
  return <div className={pending ? "space-y-1 px-2 pb-1 text-muted-foreground" : "px-1 text-2xs text-muted-foreground"}>
    {lines.length > 0 && <p className="font-medium">{lines.join(" · ")}</p>}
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

function AgentRow({ run, unavailable, emphasis, extra }: {
  run: LoopRunView; unavailable: boolean; emphasis: "active" | "blocked" | null; extra?: ReactNode;
}) {
  const navigate = useBbNavigate();
  const { workerId } = run;
  const linked = !unavailable && workerId && !run.workerDeleted && run.state !== "deleted";
  const task = run.phase === "Apply" && run.heading === "Verify" ? taskNames.Repair :
    run.afterCorrection && run.phase === "Review" ? "Review revision" :
    run.afterCorrection && run.phase === "Verify" ? "Verify fix" : taskNames[run.phase];
  const outcome = run.outcome && outcomeLabel(run.phase, run.outcome);
  const label = unavailable ? "Attempt status unavailable" : rowLabel(run, outcome);
  const failed = !unavailable && ["failed", "rejected", "interrupted", "cancelled", "deleted"].includes(run.state);
  const blocked = !unavailable && (emphasis === "blocked" || run.blocker || run.outcome === "escalate" ||
    (run.launch && run.launch !== "waiting"));
  const done = !unavailable && run.state === "completed" && !blocked && !run.recheck &&
    (run.phase === "Archive" ? run.closeout?.archiveConfirmed : !!run.outcome);
  const live = !unavailable && (run.active || run.state === "cancelling") && !blocked;
  const highlighted = !unavailable && !!emphasis;
  const rowClass = taskRow + " w-full text-left " + (highlighted ? tint + " " : "") +
    (failed ? "text-destructive-text" : blocked ? "text-warning-text" : live ? activeColor : "text-muted-foreground");
  const summary = <>
    <Icon name={failed || blocked ? "CircleAlert" : done ? "Check" : live ? "LoaderCircle" : "Circle"}
      className={glyph + (done ? " " + doneColor : "")} aria-hidden />
    <span data-loop-task className={"min-w-0 grow break-words " + (highlighted ? "font-semibold text-foreground" : "")}>{task}</span>
    <span data-loop-outcome className="min-w-0 max-w-[55%] break-words text-right text-2xs">{label}</span>
    {!unavailable && <RunDuration key={run.runId} run={run} />}
  </>;
  const note = run.launch ? run.launch !== "waiting" ? launchActions[run.launch] : null : run.diagnostic;
  return <li data-loop-attempt>
    {linked
      ? <button type="button" className={rowClass + " cursor-pointer hover:ring-1 hover:ring-inset hover:ring-border focus-visible:outline"}
          aria-label={`Open worker for ${task}`} onClick={() => navigate.toThread(workerId)}>{summary}</button>
      : <div className={rowClass}>{summary}</div>}
    <div className="space-y-0.5 pl-7 pr-2 text-2xs text-muted-foreground empty:hidden">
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
type Render = (rows: LoopRunView[], more: ReactNode, stale: ReadonlySet<string>, partial: boolean) => ReactNode;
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
    </>, stale, next !== null)}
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
  planned: "Planned", active: "In progress", blocked: "Blocked", stopped: "Stopped",
  done: "Done", recheck: "Needs a fresh check",
};
const statusColor: Record<LoopDeliveryView["phases"][number]["status"], string> = {
  planned: "text-muted-foreground/30", active: activeColor, blocked: "text-warning-text",
  stopped: "text-muted-foreground/55", done: doneColor, recheck: "text-warning-text/60",
};

function Strip({ phases }: { phases: LoopDeliveryView["phases"] }) {
  return <ol aria-label="Delivery progress" className="m-0 grid list-none grid-cols-4 gap-1 p-0">
    {phases.map(({ phase, status }) => <li key={phase} className={statusColor[status]}>
      <div aria-hidden className="h-[3px] rounded-full bg-current" />
      <span className="sr-only">{phase} · {statusWords[status]}</span>
    </li>)}
  </ol>;
}

// A projected heading with history can precede the page that contains its attempts.
function PhaseSection({ summary, runs, current, unavailable, actions, hasStopFeedback, notice, currentStatus, partial, waitingForParent }: {
  summary: LoopDeliveryView["phases"][number]; runs: LoopRunView[]; current: LoopRunView;
  unavailable: ReadonlySet<string>; actions(run: LoopRunView): ReactNode;
  hasStopFeedback: boolean; notice: ReactNode; currentStatus: string | null; partial: boolean; waitingForParent: boolean;
}) {
  const { phase, status, planned } = summary;
  const [manual, setManual] = useState<boolean>();
  const isCurrent = current.heading === phase;
  const settledCorrection = waitingForParent && current.outcome === "next" &&
    (current.phase === "Revise" || (current.phase === "Apply" && phase === "Verify"));
  const open = manual ?? ((status === "active" && !settledCorrection) ||
    status === "blocked" || status === "stopped" || hasStopFeedback);
  const hasHistory = runs.length > 0 || (partial && status !== "planned");
  const phaseClass = "flex min-h-9 min-w-0 items-center gap-1.5 rounded-md px-1";
  const title = <span data-loop-phase-name className={status === "planned"
    ? "shrink-0 font-medium text-muted-foreground @min-[350px]:min-w-[55px]"
    : status === "done" ? "font-medium text-muted-foreground" : "font-semibold"}>{phase}</span>;
  if (!hasHistory) return <div data-loop-phase={phase} className={phaseClass + " text-muted-foreground"}>
    <Icon name="Circle" className={glyph} aria-hidden />
    {title}
    {planned.length > 0 && <span className="min-w-0 break-words">{planned.map(task => taskNames[task]).join(" · ")}</span>}
    <span className="ml-auto shrink-0 text-2xs">{statusWords[status]}</span>
  </div>;
  const statusText = waitingForParent ? "Waiting for parent" : isCurrent && currentStatus ? currentStatus : status === "done" && !partial ?
    `${runs.length} ${runs.length === 1 ? "run" : "runs"}` : statusWords[status];
  return <details data-loop-phase={phase} open={open}
    onToggle={event => { if (event.currentTarget.open !== open) setManual(event.currentTarget.open); }} className="group">
    <summary className={phaseClass + " cursor-pointer list-none hover:bg-muted focus-visible:outline [&::-webkit-details-marker]:hidden"}>
      <Icon name="ChevronRight" className={glyph + " text-muted-foreground group-open:rotate-90"} aria-hidden />
      {title}
      <span data-loop-phase-status className={"ml-auto text-right text-2xs " +
        (status === "active" ? activeColor : status === "blocked" ? "text-warning-text" : "text-muted-foreground")}>{statusText}</span>
      {status === "done" && <Icon name="Check" className={glyph + " " + doneColor} aria-hidden />}
    </summary>
    <div className="ml-1.5 sm:ml-3.5">
      {runs.length === 0 && <p className="px-2 text-2xs text-muted-foreground">Earlier attempts are available through the history below.</p>}
      <ul className="m-0 list-none space-y-0.5 p-0">
        {runs.map(run => <AgentRow key={run.runId} run={run} unavailable={unavailable.has(run.runId)}
          emphasis={run.runId !== current.runId ? null : status === "blocked" ? "blocked" :
            status === "active" && (run.active || run.state === "cancelling") ? "active" : null}
          extra={actions(run)} />)}
        {planned.map(task => <li key={task} data-loop-planned className={taskRow + " text-muted-foreground"}>
          <Icon name="Circle" className={glyph} aria-hidden />
          <span className="min-w-0 break-words">{
            task === "Review" && ((isCurrent && current.phase === "Revise") || planned.includes("Revise")) ? "Review revision" :
            task === "Verify" && ((isCurrent && current.phase === "Apply" && phase === "Verify") || planned.includes("Repair")) ? "Verify fix" :
            taskNames[task]
          }</span>
          <span className="ml-auto shrink-0 text-2xs">Planned</span>
        </li>)}
      </ul>
      {isCurrent && notice}
    </div>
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
    className={panel ? "h-full overflow-y-auto p-2 text-xs sm:p-4" : "my-2 text-xs"}>
    {unavailable && <p role="status">Side panel unavailable. Showing progress here.</p>}
    {error && <p role="alert">Could not refresh Loop delivery. Saved details may be stale.</p>}
    {loading ? <p aria-busy="true">Loading Loop delivery…</p> : delivery ?
      <article className="@container mx-auto max-w-[530px] rounded-xl border border-border bg-muted/30 p-2 pb-1.5 sm:p-3 sm:pb-2">
      <Pager lookup={lookup} cursor={delivery.nextCursor} rows={delivery.history} currentRunId={delivery.current.runId}
        render={(rows, more, stale, partial) => {
        const { current, hold, disposition, checkoutReleased } = delivery;
        const confirmed = disposition === "confirmed-archive";
        const complete = confirmed && checkoutReleased;
        const pending = disposition === "pending";
        const waitingForParent = pending && !error && !delivery.incomplete && hold === "delivery" &&
          current.continuation === "explicit" && current.workerId !== null && current.state === "completed" &&
          (current.outcome === "next" || current.outcome === "iterate") && !current.blocker &&
          !current.cancellation && !current.clearanceRefused && delivery.phases.some(phase => phase.planned.length > 0) &&
          current.phase !== "Archive";
        const phases = confirmed && !complete ? delivery.phases.map(summary => summary.phase === "Archive"
          ? { ...summary, status: "active" as const } : summary) : delivery.phases;
        const status = phases.find(summary => summary.phase === current.heading)?.status;
        const stopped = status === "stopped" || hold === "owner-stopped";
        const blocked = status === "blocked" || disposition === "inspection";
        const running = current.active && current.state === "running";
        const overall = error ? "Status stale" : complete ? "Complete" : confirmed ? "Settling" :
          stopped ? "Stopped" : blocked ? "Blocked" : running ? "Running" : "Waiting";
        const overallColor = error || stopped ? "text-muted-foreground" : complete ? doneColor :
          blocked ? "text-warning-text" : activeColor;
        const currentStatus = confirmed && !complete ? "Settling" :
          status === "active" ? stateLabels[current.state] ?? "Waiting" : null;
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
        return <>
          <header className="mb-3 flex items-center gap-2">
            <Icon name="Workflow" className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 grow break-words text-sm font-semibold">{current.change}</span>
            <span data-loop-state className={"shrink-0 rounded-full px-2 py-0.5 text-2xs font-medium " +
              tint + " " + overallColor}>{overall}</span>
          </header>
          <Strip phases={phases} />
          <div className="mt-1">
            {phases.map(summary => <PhaseSection key={summary.phase} summary={summary}
              runs={[...runs.values()].filter(run => run.heading === summary.phase)} current={current}
              unavailable={unavailableRuns} actions={actions} currentStatus={currentStatus} partial={partial}
              waitingForParent={waitingForParent && current.heading === summary.phase}
              hasStopFeedback={stopTargets.some(run => run.heading === summary.phase)} notice={pending ? notice : null} />)}
            {more}
          </div>
          {!pending && notice}
        </>;
      }} />
      {delivery.incomplete && <p role="alert">Incomplete history. Some attempts could not be ordered.</p>}
      {!panel && !embedded && <button type="button" className={buttonClass} onClick={open}>Open in right panel
        <Icon name="ArrowRight" className="size-3" aria-hidden /></button>}
    </article> : !error && <p role="alert">Loop delivery unavailable in this thread.</p>}
  </section>;
}
