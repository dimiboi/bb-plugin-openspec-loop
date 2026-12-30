// Adapted from BB Workflows (BB 0.52.0), app.tsx. See LICENSES/BB-WORKFLOWS.txt and NOTICE.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  experimental_CollapsibleStackCard as CollapsibleStackCard,
  experimental_copyToClipboard,
  experimental_useAppPanel,
  experimental_useRpcMutation,
  experimental_useRpcQuery,
  useBbNavigate,
  useComposer,
  type ComposerDraftSnapshot,
  type ExperimentalThreadActionTabProps,
  type PluginMessageDirectiveProps,
} from "@get-bb/plugin-sdk/app";
import { ActivityRowIcon, ActivityRowText } from "../components/ui/activity-row.tsx";
import type { ActivityRowState } from "../components/ui/activity-row-styles.ts";
import { Icon } from "../components/ui/icon.tsx";
import { WorkflowStatusPill } from "../components/ui/workflow-progress.tsx";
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

const stateLabels: Record<LoopRunView["state"], string> = {
  reserved: "Reserved",
  dispatching: "Dispatching",
  queued: "Queued",
  attached: "Attached",
  running: "Running",
  held: "Held",
  cancelling: "Cancelling",
  completed: "Completed",
  failed: "Failed",
  interrupted: "Interrupted",
  cancelled: "Cancelled",
  archived: "Worker archived",
  deleted: "Worker deleted",
  rejected: "Rejected before launch",
};

const cancellationLabels: Record<NonNullable<LoopRunView["cancellation"]>, string> = {
  requested: "Worker stop requested",
  acknowledged: "BB acknowledged the stop request",
  uncertain: "BB stop acknowledgement unavailable.",
};

const outcomeLabels: Record<NonNullable<LoopRunView["outcome"]>, string> = {
  next: "Next phase requested",
  iterate: "Needs another pass",
  escalate: "Needs owner attention",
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

function runActivityState(run: LoopRunView): ActivityRowState {
  if (run.state === "failed" || run.state === "rejected") return "failed";
  if (run.state === "completed") return "completed";
  return run.active && run.state === "running" ? "active" : "muted";
}

function RunState({ run }: { run: LoopRunView }) {
  if (run.state === "completed" || run.state === "failed" || run.state === "cancelled")
    return <WorkflowStatusPill state={run.state} />;
  return (
    <span className="shrink-0 rounded-full bg-surface-recessed px-2 py-0.5 text-2xs font-medium text-muted-foreground">
      {stateLabels[run.state]}
    </span>
  );
}

function formatDuration(startedAt: number, finishedAt: number) {
  const totalSeconds = Math.max(0, Math.round((finishedAt - startedAt) / 1_000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return [hours > 0 ? `${hours}h` : null, `${minutes}m`, `${seconds}s`].filter(Boolean).join(" ");
}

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

function RunSummary({ run }: { run: LoopRunView }) {
  const activity = runActivityState(run);
  return (
    <>
      <ActivityRowIcon state={activity} name="Workflow" className="size-3.5 shrink-0" />
      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
        <ActivityRowText state={activity} className="min-w-0 truncate no-underline" title={run.title}>
          {run.title}
        </ActivityRowText>
        <RunDuration key={run.runId} run={run} />
      </span>
      <RunState run={run} />
    </>
  );
}

type Scope = { threadId: string; handoffId: string };

// Session storage is site scoped. Share an explicit selection between a mounted
// directive and an already open tab. Never store evidence or Stop eligibility.
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const lastSelection = new Map<string, string>();
const volatileSelections = new Map<string, string | null>();
function useSelection({ threadId, handoffId }: Scope) {
  const key = `openspec-loop:selection:${threadId}:${handoffId}`;
  function read() {
    if (volatileSelections.has(key)) return volatileSelections.get(key);
    try {
      const id = window.sessionStorage.getItem(key);
      if (id === null) lastSelection.delete(key);
      else lastSelection.set(key, id);
      return id;
    } catch {
      const id = lastSelection.get(key) ?? null;
      volatileSelections.set(key, id);
      return id;
    }
  }
  const runId = useSyncExternalStore(subscribe, read, read);
  function select(id: string | null) {
    try {
      if (id === null) window.sessionStorage.removeItem(key);
      else window.sessionStorage.setItem(key, id);
      volatileSelections.delete(key);
    } catch {
      volatileSelections.set(key, id);
    }
    if (id === null) lastSelection.delete(key);
    else lastSelection.set(key, id);
    for (const listener of listeners) listener();
  }
  return { runId, select, storageError: runId === undefined || volatileSelections.has(key) };
}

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
        aria-label={`Open delivery ${row.change} ${row.id}`}>Open <Icon name="ArrowRight" className="size-3" aria-hidden /></button>}
    </div>
    <code className="break-all text-xs text-muted-foreground">bb openspec-loop status {row.id} --json</code>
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

const triggerLabels = {
  start: "Parent start",
  advance: "Parent advance",
  resume: "Parent resume",
  delegated: "Delegated transition",
};

const continuationLabels = {
  explicit: "Parent advances each phase",
  granted: "Loop can continue eligible phases",
  suspended: "Parent inspection required",
  revoked: "Delegation revoked",
  ended: "Delegation ended",
};

const noticeLabels = {
  sending: "Sending",
  sent: "Sent",
  uncertain: "Delivery uncertain",
  unavailable: "Unavailable",
  delegated: "Routine notice skipped",
};

function Attempt({ run, expanded = false }: { run: LoopRunView; expanded?: boolean }) {
  const navigate = useBbNavigate();
  const { workerId, selection, startedAt, finishedAt } = run;
  return <div className="space-y-1.5">
    <div className="flex items-center gap-2"><RunSummary run={run} /></div>
    <p className="text-muted-foreground">{triggerLabels[run.trigger]}</p>
    {run.holdNotice && <p role="status">Launch hold notice · {noticeLabels[run.holdNotice]}</p>}
    {run.diagnostic && <p role="status">{run.diagnostic}</p>}
    {run.cancellation && <p>{cancellationLabels[run.cancellation]}</p>}
    {run.outcome && <p>Loop result · {outcomeLabels[run.outcome]}</p>}
    {run.blocker && <p className="text-warning-text">{blockerLabels[run.blocker]}</p>}
    {run.decisionStates?.map((state, index) => <p key={index}>Decision {index + 1} · {decisionLabels[state]}</p>)}
    {run.clearanceRefused && <p>Clearance refusal recorded</p>}
    <code className="block break-all text-2xs text-muted-foreground">{run.runId}</code>
    {expanded && <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-muted-foreground">
      <dt>At launch</dt><dd>{run.continuePhases ? "Continuation granted" : "Explicit parent control"}</dd>
      <dt>Completion notice</dt><dd>{run.notice ? noticeLabels[run.notice] : "None recorded"}</dd>
      <dt>Attempt</dt><dd className="break-all font-mono">{run.attempt}</dd>
      <dt>Call</dt><dd className="break-all font-mono">{run.callId}</dd>
      <dt>Model</dt><dd className="break-words">{[selection.provider, selection.model, selection.reasoningLevel].filter(Boolean).join(" · ")}</dd>
      <dt>Reserved</dt><dd>{new Date(run.reservedAt).toLocaleString()}</dd>
      {startedAt !== null && <><dt>Started</dt><dd>{new Date(startedAt).toLocaleString()}</dd></>}
      {finishedAt !== null && <><dt>Finished</dt><dd>{new Date(finishedAt).toLocaleString()}</dd></>}
    </dl>}
    {run.workerDeleted && run.state !== "deleted" && <p className="text-muted-foreground">Worker deleted</p>}
    {workerId && !run.workerDeleted && run.state !== "deleted" && <button type="button" className={buttonClass}
      aria-label={`Open worker thread ${workerId}`} onClick={() => navigate.toThread(workerId)}>
      Open worker <Icon name="ArrowRight" className="size-3" aria-hidden />
    </button>}
    {expanded && !workerId && <p className="text-muted-foreground">No verified worker</p>}
  </div>;
}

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
  received: "Response received · Awaiting parent interpretation",
  answered: "Decision answered",
  reserved: "Resuming · Awaiting clearance",
  delivered: "Answer delivered",
  blocked: "Blocked · Ask the parent to inspect the delivery",
};

function Answer({ id }: { id: string }) {
  const [expanded, setExpanded] = useState(false);
  return <>
    <button type="button" className={buttonClass + " border border-border"}
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>Answer</button>
    {expanded && <p role="status">Check the parent composer at the bottom of this conversation.
      Only answer if Decision details shows decision <code className="break-all">{id}</code>.
      If the matching form is missing, ask the parent to inspect the delivery.</p>}
  </>;
}

function Progress({ delivery, canGuide }: { delivery: LoopDeliveryView; canGuide: boolean }) {
  const { completed, current, remaining, hold, disposition, decision, checkoutReleased } = delivery;
  const pending = disposition === "pending";
  const blocked = hold === "decision";
  return <div className="space-y-2">
    {completed.length > 0 && <div className="flex flex-wrap gap-1" aria-label="Completed outcomes">
      {completed.map(({ phase, title, outcome }, index) =>
        <span key={index} className="rounded-md bg-surface-recessed px-2 py-1 text-2xs text-muted-foreground">
          <strong>{title.split(":")[0] || phase}</strong> · {outcomeLabels[outcome]}
        </span>)}
    </div>}
    <div className="space-y-1 border-l-2 border-border pl-2.5">
      {pending && <p>{continuationLabels[current.continuation]}</p>}
      {!pending && <p className="font-medium">{dispositions[disposition]}</p>}
      {decision && <p className={blocked ? "font-medium text-warning-text" : undefined}>{progressLabels[decision]}</p>}
      {pending && blocked && decision === "presented" && delivery.decisionId && canGuide &&
        <Answer key={delivery.decisionId} id={delivery.decisionId} />}
      {pending && hold && hold !== "decision" && hold !== "delivery" && <p>{reasonLabels[hold]}</p>}
      {pending && !blocked && current.state === "completed" && <p>Pending confirmation</p>}
      <p className="text-muted-foreground">{checkoutReleased ? "Checkout released" : "Checkout held"}</p>
    </div>
    {pending && remaining.length > 0 && <p className="text-muted-foreground">
      If work continues · {remaining.join(" → ")}
    </p>}
  </div>;
}

function empty(draft: ComposerDraftSnapshot) {
  return !draft.text.length && !draft.mentions.length && !draft.attachments.length;
}

function Inspection({ threadId, run }: { threadId: string; run: LoopRunView }) {
  const composer = useComposer();
  const [notice, setNotice] = useState("");
  const disclosure = "For the current Archive run, status may reconcile an existing Archive intent and release the checkout.";
  const request = `For OpenSpec Loop delivery ${run.handoffId}, run only bb openspec-loop status ${run.runId} --json ` +
    `in this parent thread and report the evidence. ${disclosure} Do not advance or resume the delivery or run any other command.`;
  const ownsDraft = composer.scope.kind === "thread" && composer.scope.threadId === threadId;
  function draft() {
    if (!ownsDraft || composer.isSubmitting) return;
    try {
      // The owner may have started typing after the button was rendered.
      composer.replace(current => empty(current) ? { ...current, text: request } : current);
      setNotice(composer.draft.text === request ? "Draft ready for review." : "Draft unchanged. Copy the request instead.");
    } catch {
      setNotice("Draft unavailable. Copy the request instead.");
    }
  }
  async function copy() {
    setNotice(await experimental_copyToClipboard({ text: request }) ? "Request copied." : request);
  }
  return <div className="space-y-1">
    <p className="text-muted-foreground">Review and send the request yourself. {disclosure}</p>
    <div className="flex flex-wrap gap-1">
      {ownsDraft && !composer.isSubmitting && empty(composer.draft) &&
        <button type="button" className={buttonClass} onClick={draft}>Draft inspection request</button>}
      <button type="button" className={buttonClass} onClick={copy}>Copy inspection request</button>
    </div>
    {notice && <p role="status" className="break-words text-muted-foreground">{notice}</p>}
  </div>;
}

function StopWorker({ threadId, run, refresh }: { threadId: string; run: LoopRunView; refresh(): Promise<void> }) {
  const stop = experimental_useRpcMutation({ contract: loopUiRpcContract, method: "loopStopRun" });
  type Target = "queued" | "running";
  const [notice, setNotice] = useState<{ text: string; refused?: Target }>();
  const sent = useRef<Target | "all" | null>(null);
  const { handoffId, workerId, runId, state } = run;
  const input = run.canStop && run.active && workerId && (state === "queued" || state === "running")
    ? { ownerThreadId: threadId, handoffId, workerId, runId, target: state } as const : null;
  async function submit() {
    if (!input || sent.current === "all" || sent.current === input.target) return;
    sent.current = "all";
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
    {notice.text} This panel shows saved state. For current evidence ask the parent to inspect{" "}
    <code className="break-all">bb openspec-loop status {runId} --json</code>.
  </p>;
  return input ?
    <button type="button" onClick={submit} className={buttonClass + " border border-border text-destructive-text"}>
      Stop worker
    </button> : null;
}

type Lookup = Scope & { runId?: string | null };
function useDelivery({ threadId, handoffId, runId }: Lookup, cursor?: string) {
  const input = { ownerThreadId: threadId, handoffId, ...(runId != null && { runId }), ...(cursor && { cursor }) };
  const enabled = loopUiRpcContract.loopDeliveryView.input.safeParse(input).success;
  const query = experimental_useRpcQuery({ contract: loopUiRpcContract, method: "loopDeliveryView", input, enabled });
  useRefreshOnMount(query);
  const data = query.data?.delivery;
  const delivery = enabled && data && data.current.handoffId === handoffId && data.selected.handoffId === handoffId &&
    data.selected.runId === (runId ?? data.current.runId) && data.history.every(row => row.handoffId === handoffId)
    ? data : null;
  return { delivery, fetching: query.isFetching, loading: enabled && !query.data && !query.error, error: !!query.error, refresh: query.refetch };
}

type HistoryProps = { lookup: Lookup; select(id: string): void };
function MoreHistory({ lookup, select, cursor }: HistoryProps & { cursor: string }) {
  const { delivery, loading, error } = useDelivery(lookup, cursor);
  if (loading) return <p aria-busy="true">Loading more attempts…</p>;
  if (!delivery || delivery.incomplete) return <p role="alert">Incomplete history. More attempts are unavailable.</p>;
  return <>
    {error && <p role="alert">Could not refresh history. These attempts may be stale.</p>}
    <HistoryPage lookup={lookup} select={select} page={delivery} />
  </>;
}

function HistoryPage({ lookup, select, page }: HistoryProps & { page: LoopDeliveryView }) {
  const [expanded, setExpanded] = useState(false);
  const { nextCursor } = page;
  return <>
    <ol className="m-0 list-none space-y-3 p-0">
      {page.history.map(run => <li key={run.runId} className="my-3 space-y-1 border-l border-border pl-3">
        <Attempt run={run} expanded />
        <button type="button" className={buttonClass} onClick={() => select(run.runId)}
          aria-pressed={lookup.runId === run.runId}>Select attempt</button>
      </li>)}
    </ol>
    {nextCursor && (expanded
      ? <MoreHistory key={nextCursor} lookup={lookup} select={select} cursor={nextCursor} />
      : <button type="button" className={buttonClass} onClick={() => setExpanded(true)}>Show more attempts</button>)}
  </>;
}

function Delivery({ threadId, handoffId, panel = false, embedded = false }: Scope & { panel?: boolean; embedded?: boolean }) {
  const { runId, select, storageError } = useSelection({ threadId, handoffId });
  const lookup = { threadId, handoffId, runId };
  const { delivery, loading, error, fetching, refresh } = useDelivery(lookup);
  const { open, unavailable } = useOpenDelivery(handoffId, delivery?.current.change ?? "");
  const selected = delivery?.selected;
  const history = useRef<HTMLDetailsElement>(null);
  function inspect(id: string) {
    select(id);
    if (history.current) history.current.open = false;
  }
  return <section aria-label={panel ? "OpenSpec Loop delivery details" : embedded ? "Open delivery progress" : "OpenSpec Loop preview"}
    className={panel ? "h-full space-y-3 overflow-y-auto p-4 text-xs" : "my-2 space-y-3 rounded-lg border border-border bg-popover p-3 text-xs"}>
    {storageError && <p role="status">Session storage unavailable. Selection may be lost on reload.</p>}
    {unavailable && <p role="status">Side panel unavailable. Showing progress here.</p>}
    {error && <p role="alert">Could not refresh Loop delivery. Saved details may be stale.</p>}
    {runId != null && <button type="button" className={buttonClass} onClick={() => select(null)}>Follow current work</button>}
    {loading ? <p aria-busy="true">Loading Loop delivery…</p> : delivery && selected ? <>
      <Attempt run={delivery.current} expanded={panel && runId == null} />
      <Progress delivery={delivery} canGuide={!embedded && !error && !fetching && !delivery.incomplete &&
        selected.runId === delivery.current.runId && selected.attempt === delivery.current.attempt &&
        selected.callId === delivery.current.callId && !!selected.decisionStates?.includes("presented")} />
      {runId != null && <section aria-label="Selected attempt" className="space-y-2 border-t border-border pt-3">
        <h3 className="font-medium">Selected attempt</h3><Attempt run={selected} expanded />
      </section>}
      {panel && !error && selected.runId === delivery.current.runId &&
        <StopWorker key={"stop:" + selected.runId} threadId={threadId} run={selected} refresh={refresh} />}
      {!embedded && <Inspection key={"inspection:" + selected.runId} threadId={threadId} run={selected} />}
      {delivery.incomplete && <p role="alert">Incomplete history. Some attempts could not be ordered.</p>}
      <details ref={history} className="border-t border-border pt-2">
        <summary className="cursor-pointer font-medium">Attempt history</summary>
        <HistoryPage lookup={lookup} page={delivery} select={inspect} />
      </details>
      {!panel && !embedded && <button type="button" className={buttonClass} onClick={open}>Open in right panel
        <Icon name="ArrowRight" className="size-3" aria-hidden /></button>}
    </> : !error && <p role="alert">Loop delivery or selected attempt unavailable in this thread.</p>}
  </section>;
}
