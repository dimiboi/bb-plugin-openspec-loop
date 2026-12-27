// Adapted from BB Workflows (BB 0.52.0), app.tsx. See LICENSES/BB-WORKFLOWS.txt and NOTICE.
import { useEffect, useId, useState, type ReactNode } from "react";
import {
  experimental_useAppPanel,
  experimental_useRpcMutation,
  experimental_useRpcQuery,
  useBbNavigate,
  useComposer,
  type ExperimentalThreadActionTabProps,
  type PluginMessageDirectiveProps,
} from "@get-bb/plugin-sdk/app";
import { ActivityRowIcon, ActivityRowText } from "../components/ui/activity-row.tsx";
import { activityRowClass, type ActivityRowState } from "../components/ui/activity-row-styles.ts";
import { Icon } from "../components/ui/icon.tsx";
import {
  PROMPT_STACK_DISCLOSURE_TRIGGER_CLASS,
  PromptStackCollapseRow,
  PromptStackChevron,
  PromptStackCountSlot,
  PromptStackPeekLayers,
  useDisclosureFocusHandoff,
} from "../components/ui/prompt-stack-disclosure.tsx";
import {
  WorkflowPhaseStrip,
  WorkflowProgress,
  WorkflowStatusPill,
  type WorkflowProgressAgentState,
  type WorkflowProgressSnapshot,
} from "../components/ui/workflow-progress.tsx";
import { cn } from "../lib/utils.ts";
import { directiveRunId, loopRunTabId, loopUiRpcContract, panelRunId, type LoopRunView } from "./ui-contract.ts";

const headerButtonClass =
  "flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-none bg-transparent px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-background/80";
const openButtonClass =
  "flex min-h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-none border-l border-border/35 bg-transparent text-muted-foreground transition-colors hover:text-foreground";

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

const blockerLabels: Record<NonNullable<LoopRunView["blocker"]>, string> = {
  "native-review": "OpenSpec review blocked",
  "native-archive": "OpenSpec archive blocked",
  decision: "Owner decision required",
  revision: "Plan revision required",
  permission: "BB permission blocked",
  "checker-progress": "Checker stopped",
};

function runActivityState(run: LoopRunView): ActivityRowState {
  if (run.state === "failed" || run.state === "rejected") return "failed";
  if (run.state === "completed") return "completed";
  return run.active ? "active" : "muted";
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
  const ticking = run.startedAt !== null && (run.active || run.state === "cancelling");
  useEffect(() => {
    if (!ticking) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, [ticking]);
  if (run.startedAt === null || (!ticking && run.finishedAt === null)) return null;
  return <span className="shrink-0 text-2xs tabular-nums text-subtle-foreground"
    title="Elapsed time since the BB turn started">{formatDuration(run.startedAt, run.finishedAt ?? now)}</span>;
}

function buildProgress(run: LoopRunView): WorkflowProgressSnapshot {
  const { provider, model, reasoningLevel } = run.selection;
  const agentState: WorkflowProgressAgentState =
    run.state === "completed" ? "done" :
    run.state === "failed" ? "failed" :
    run.state === "cancelled" || run.state === "interrupted" ? "cancelled" :
    run.state === "running" || run.state === "cancelling" && run.startedAt !== null ? "running" : "queued";
  return {
    phases: [{ index: 1, title: run.phase }],
    agents: run.workerId === null ? [] : [{
      id: run.workerId,
      actionable: true,
      index: 1,
      label: run.title,
      state: agentState,
      model,
      attempt: 1,
      cached: false,
      lastProgressAt: run.finishedAt ?? run.startedAt ?? run.reservedAt,
      phaseIndex: 1,
      durationMs: run.finishedAt !== null && run.startedAt !== null
        ? Math.max(0, run.finishedAt - run.startedAt) : undefined,
      metadata: [provider, model.replace(/^claude-/, "").replace(/-\d{8}$/, ""), reasoningLevel],
    }],
  };
}

function RunProgress({ run }: { run: LoopRunView }) {
  const navigate = useBbNavigate();
  const workerId = run.workerId;
  return (
    <>
      {run.diagnostic && <p role="status" className="px-2 py-1 text-xs text-muted-foreground">{run.diagnostic}</p>}
      {run.cancellation && (
        <p role="status" className="px-2 py-1 text-xs text-muted-foreground">{cancellationLabels[run.cancellation]}</p>
      )}
      {run.outcome && <p className="px-2 py-1 text-xs text-muted-foreground">Loop result · {outcomeLabels[run.outcome]}</p>}
      {run.blocker && <p className="px-2 py-1 text-xs text-muted-foreground">{blockerLabels[run.blocker]}</p>}
      {run.closeout && (run.closeout.archiveConfirmed || run.closeout.checkoutReleased) && (
        <div className="space-y-1 px-2 py-1 text-xs text-muted-foreground">
          {run.closeout.archiveConfirmed && <p>Archive confirmed</p>}
          <p>{run.closeout.checkoutReleased ? "Checkout released" : "Checkout held"}</p>
        </div>
      )}
      <WorkflowProgress
        progress={buildProgress(run)}
        settled={!run.active && run.state !== "cancelling"}
        currentPhaseIndex={1}
        collapsiblePhases
        terminalState={run.state === "completed" || run.state === "failed" || run.state === "cancelled" ? run.state : undefined}
        onAgentActivate={workerId === null ? undefined : () => navigate.toThread(workerId)}
      />
    </>
  );
}

function RunStrip({ run, className }: { run: LoopRunView; className?: string }) {
  if (!run.active && run.state !== "completed" && run.state !== "failed") return null;
  return (
    <WorkflowPhaseStrip
      progress={buildProgress(run)}
      currentPhaseIndex={1}
      settled={!run.active && run.state !== "cancelling"}
      className={className}
    />
  );
}

function useRun(threadId: string, runId: string) {
  return experimental_useRpcQuery({
    contract: loopUiRpcContract,
    method: "loopRunView",
    input: { ownerThreadId: threadId, runId },
  });
}

function LoadState({ error }: { error: boolean }) {
  return error
    ? <p role="alert" className="text-sm text-muted-foreground">Could not load Loop run details.</p>
    : <p aria-busy="true" className="text-sm text-muted-foreground">Loading Loop run…</p>;
}

function MissingRun() {
  return <p role="alert" className="text-sm text-muted-foreground">Loop run details are unavailable in this thread.</p>;
}

function RefreshWarning() {
  return (
    <p role="status" className="rounded-md border border-warning/20 bg-warning/5 px-2.5 py-1.5 text-xs text-warning-text">
      Could not refresh Loop run details.
    </p>
  );
}

function useOpenRun(run: LoopRunView) {
  const panel = experimental_useAppPanel();
  return () => panel.openTab({
    tab: { id: loopRunTabId, context: { kind: "thread" }, availability: "action" },
    title: run.title,
    params: { runId: run.runId },
  });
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
        <RunDuration run={run} />
      </span>
      <RunState run={run} />
    </>
  );
}

function RunDisclosure({ run, preview, children }: { run: LoopRunView; preview?: boolean; children?: ReactNode }) {
  const [expanded, setExpanded] = useState(!!preview);
  const bodyId = useId();
  const toggleId = useId();
  const openRun = useOpenRun(run);
  const focus = useDisclosureFocusHandoff(expanded, () => setExpanded(value => !value));

  return (
    <section
      aria-label={preview ? "OpenSpec Loop preview" : "OpenSpec Loop run progress"}
      className={cn("overflow-hidden rounded-lg border border-border",
        preview ? "my-2 bg-surface-recessed" : "bg-surface-raised-solid")}
    >
      <div className="flex w-full items-stretch">
        <button
          ref={focus.triggerRef}
          type="button"
          id={toggleId}
          aria-expanded={expanded}
          aria-controls={bodyId}
          aria-label={`OpenSpec Loop: ${run.title}`}
          onClick={focus.onTriggerClick}
          className={cn(preview ? activityRowClass(runActivityState(run), headerButtonClass) : headerButtonClass,
            PROMPT_STACK_DISCLOSURE_TRIGGER_CLASS)}
        >
          <RunSummary run={run} />
          {!preview && <RunStrip run={run} className="w-16 shrink-0" />}
          <PromptStackChevron isExpanded={expanded} />
        </button>
        {!preview && (
          <button type="button" className={openButtonClass} aria-label={`Open ${run.title} in side panel`} onClick={openRun}>
            <Icon name="ArrowRight" className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      {preview && <RunStrip run={run} className="px-3 pb-2" />}
      <section
        id={bodyId}
        role="region"
        aria-labelledby={toggleId}
        aria-hidden={!expanded}
        inert={!expanded}
        className={cn("grid overflow-hidden transition-[grid-template-rows,opacity,border-color] duration-200 ease-out",
          expanded ? "grid-rows-[1fr] border-t border-border opacity-100" : "pointer-events-none grid-rows-[0fr] opacity-0")}
      >
        <div className="overflow-hidden bg-popover">
          <div className="max-h-[288px] overflow-y-auto px-2.5 py-2">
            <RunProgress run={run} />
            {preview && (
              <div className="flex flex-wrap gap-x-2 px-2 text-2xs text-subtle-foreground">
                <code className="break-all">{run.runId}</code>
              </div>
            )}
          </div>
          {!preview && (
            <div className="px-1 pb-1">
              <PromptStackCollapseRow
                buttonRef={focus.collapseRef}
                controlsId={bodyId}
                label={`Collapse ${run.title}`}
                onCollapse={focus.onCollapseClick}
              />
            </div>
          )}
        </div>
      </section>
      {children}
      {preview && (
        <div className="flex min-h-9 items-center justify-end border-t border-border-seam bg-popover px-2">
          <button
            type="button"
            onClick={openRun}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs hover:bg-accent focus-visible:outline"
          >
            Open in right panel
            <Icon name="ArrowRight" className="size-3" aria-hidden />
          </button>
        </div>
      )}
    </section>
  );
}

function ActiveRuns({ threadId }: { threadId: string }) {
  const query = experimental_useRpcQuery({
    contract: loopUiRpcContract, method: "loopActiveRuns", input: { ownerThreadId: threadId },
  });
  const runs = query.data?.runs ?? [];
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const focus = useDisclosureFocusHandoff(expanded, () => setExpanded(value => !value));
  if (expanded && runs.length < 2) setExpanded(false);
  if (!runs.length) return null;
  const collapsed = runs.length > 1 && !expanded;
  return (
    <section aria-label="Active OpenSpec Loop runs" className="flex flex-col gap-2">
      {collapsed && (
        <PromptStackPeekLayers hiddenCount={runs.length - 1}>
          <div className="overflow-hidden rounded-lg border border-border bg-surface-raised-solid">
            <button
              ref={focus.triggerRef}
              type="button"
              aria-expanded={false}
              aria-controls={listId}
              aria-label={`${runs.length} active Loop runs. Show all`}
              onClick={focus.onTriggerClick}
              className={cn(headerButtonClass, PROMPT_STACK_DISCLOSURE_TRIGGER_CLASS, "w-full")}
            >
              <RunSummary run={runs[0]} />
              <PromptStackCountSlot count={runs.length} />
            </button>
          </div>
        </PromptStackPeekLayers>
      )}
      <div hidden={collapsed}>
        <div id={listId} className="flex flex-col gap-2">
          {runs.map(run => <RunDisclosure key={run.runId} run={run} />)}
        </div>
        {runs.length > 1 && expanded && (
          <PromptStackCollapseRow buttonRef={focus.collapseRef} controlsId={listId}
            label="Collapse active Loop runs" onCollapse={focus.onCollapseClick} />
        )}
      </div>
    </section>
  );
}

export function LoopProgressBanner() {
  const { scope } = useComposer();
  return scope.kind === "thread" ? <ActiveRuns key={scope.threadId} threadId={scope.threadId} /> : null;
}

function PreviewLoaded({ threadId, runId }: { threadId: string; runId: string }) {
  const query = useRun(threadId, runId);
  if (!query.data) return <LoadState error={!!query.error} />;
  if (!query.data.run) return <MissingRun />;
  return (
    <RunDisclosure run={query.data.run} preview>
      {query.error && <div className="border-t border-border-seam bg-popover px-3 py-2"><RefreshWarning /></div>}
    </RunDisclosure>
  );
}

export function LoopPreview({ attributes, message }: PluginMessageDirectiveProps) {
  const runId = directiveRunId(attributes);
  if (!runId) return <p role="alert" className="text-sm text-muted-foreground">OpenSpec Loop preview requires a valid run attribute.</p>;
  return <PreviewLoaded key={`${message.threadId}:${runId}`} threadId={message.threadId} runId={runId} />;
}

function PanelLoaded({ threadId, runId }: { threadId: string; runId: string }) {
  const navigate = useBbNavigate();
  const query = useRun(threadId, runId);
  const stopRun = experimental_useRpcMutation({ contract: loopUiRpcContract, method: "loopStopRun" });
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  if (!query.data) return <div className="p-4"><LoadState error={!!query.error} /></div>;
  const run = query.data.run;
  if (!run) return <div className="p-4"><MissingRun /></div>;

  const workerId = run.workerId;
  async function stop() {
    if (stopping || !run?.canStop || workerId === null) return;
    setStopping(true);
    setStopError(null);
    try {
      const outcome = await stopRun.mutate({ ownerThreadId: threadId, runId, workerId });
      if (!outcome.cancellationRecorded) setStopError("This worker is no longer eligible for panel Stop.");
    } catch {
      setStopError("Could not confirm the Stop request.");
    } finally {
      await query.refetch();
      setStopping(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-border" aria-label="OpenSpec Loop run details">
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{run.title}</h2>
          <RunState run={run} />
        </div>
        <div className="mt-2 flex items-center gap-2">
          <RunDuration run={run} />
        </div>
        <RunStrip run={run} className="mt-3" />
        {stopError && (
          <p role="alert" className="mt-3 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive-text">
            {stopError} This panel shows saved state. In the owning parent, run{" "}
            <code className="break-all">bb openspec-loop status {runId} --json</code> for current evidence.
          </p>
        )}
        {query.error && <div className="mt-3"><RefreshWarning /></div>}
        <div className="my-4 h-px bg-border-seam" />
        <h3 className="mb-2 text-xs font-medium text-muted-foreground">Phase</h3>
        <RunProgress run={run} />
        <div className="my-4 h-px bg-border-seam" />
        <h3 className="mb-2 text-xs font-medium text-muted-foreground">Run details</h3>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          <dt className="text-subtle-foreground">Run ID</dt>
          <dd className="break-all text-right font-mono">{run.runId}</dd>
          <dt className="text-subtle-foreground">Reserved</dt>
          <dd className="text-right">{new Date(run.reservedAt).toLocaleString()}</dd>
          <dt className="text-subtle-foreground">Worker</dt>
          <dd className="break-all text-right">
            {workerId === null ? (run.active ? "Awaiting verified attachment" : "No verified attachment") : (
              <button
                type="button"
                aria-label={`Open worker thread ${workerId}`}
                onClick={() => navigate.toThread(workerId)}
                className="cursor-pointer font-mono hover:underline focus-visible:outline"
              >
                {workerId}
              </button>
            )}
          </dd>
        </dl>
      </div>
      {run.canStop && workerId !== null && (
        <div className="border-t border-border-seam p-3">
          <button
            type="button"
            className="w-full cursor-pointer rounded-md border border-border px-3 py-1.5 text-xs text-destructive-text hover:bg-accent focus-visible:outline disabled:opacity-50"
            disabled={stopping || !!query.error}
            onClick={() => void stop()}
          >
            {stopping ? "Stopping…" : "Stop worker"}
          </button>
        </div>
      )}
    </div>
  );
}

export function LoopRunPanel({ threadId, params }: ExperimentalThreadActionTabProps) {
  const runId = panelRunId(params);
  return runId
    ? <PanelLoaded key={`${threadId}:${runId}`} threadId={threadId} runId={runId} />
    : <div className="p-4"><p className="text-sm text-muted-foreground">Open an exact Loop run from its preview or progress card.</p></div>;
}
