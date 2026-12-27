import { useCallback, useEffect, useRef, useState } from "react";
import {
  definePluginApp,
  experimental_CollapsibleStackCard as CollapsibleStackCard,
  experimental_ProviderModelPicker as ProviderModelPicker,
  experimental_useRpcQuery as useRpcQuery,
  useComposer,
  useRpc,
  useSdk,
  type ExperimentalProviderModelPickerValue,
} from "@get-bb/plugin-sdk/app";
import {
  SETTINGS_INLINE_SELECT_CLASS,
  SettingsList,
  SettingsListItem,
  SettingsListMessage,
} from "./components/ui/settings-section";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/select";
import { closeoutContract, type CloseoutRow } from "./src/closeout.ts";
import type { preferencesContract, PreferenceSettings, SavedPreference } from "./src/phase-preferences.ts";
import { sameRecord } from "./src/preference-equality.ts";
import { resolvePickerRoute, type PickerHost, type PickerProject } from "./src/picker-routing.ts";
import { createPickGuard } from "./src/pick-guard.ts";
import { phases, type Phase } from "./src/phases.ts";
import { LoopPreview, LoopProgressBanner, LoopRunPanel } from "./src/execution-app.tsx";
import { loopPreviewId, loopRunTabId } from "./src/ui-contract.ts";

type Row = SavedPreference | { error: string } | undefined;
type Project = PickerProject & { name: string };
type Pending = { saved: SavedPreference; replacement: SavedPreference };

const ALL = "all";
const empty: PreferenceSettings = { all: {}, projects: {} };
const describe = (value: SavedPreference) =>
  [value.provider, value.model, value.reasoningLevel, value.serviceTier].filter(Boolean).join(" · ");
const isSaved = (row: Row): row is SavedPreference => row !== undefined && !("error" in row);
const toValue = (value: SavedPreference): ExperimentalProviderModelPickerValue =>
  ({ providerId: value.provider, model: value.model, reasoningLevel: value.reasoningLevel, serviceTier: value.serviceTier });
const toSaved = (value: ExperimentalProviderModelPickerValue): SavedPreference => ({
  provider: value.providerId, model: value.model, reasoningLevel: value.reasoningLevel,
  ...(value.serviceTier ? { serviceTier: value.serviceTier } : {}),
});

function PhaseSettings() {
  const rpc = useRpc<typeof preferencesContract>();
  const sdk = useSdk();
  const initialRpc = useRef(rpc);
  const [settings, setSettings] = useState(empty);
  const [projects, setProjects] = useState<Project[]>([]);
  const [hosts, setHosts] = useState<PickerHost[]>([]);
  const [primaryHostId, setPrimaryHostId] = useState<string | null>(null);
  const [scope, setScope] = useState(ALL);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<Record<string, Pending>>({});
  // The picker also calls onChange on its own when BB replaces an out-of-date value, which must not be saved unasked.
  const armed = useRef(createPickGuard());
  const busyRef = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const reload = useCallback(async () => {
    try {
      setSettings(await initialRpc.current.call("readSettings"));
      setReadError(undefined);
    } catch (error) {
      setReadError(String(error));
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([reload(), sdk.projects.list({ includePersonal: true }).then(list => {
      if (active) setProjects(list.map(project => ({ id: project.id, name: project.name, sources: project.sources })));
    }).catch(error => { if (active) setReadError(String(error)); }),
      sdk.system.config().then(config => { if (active) setPrimaryHostId(config.primaryHostId); })
        .catch(error => { if (active) setReadError(String(error)); }),
      sdk.hosts.list().then(list => { if (active) setHosts(list); })
        .catch(error => { if (active) setReadError(String(error)); })])
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload, sdk]);

  const projectId = scope === ALL ? null : scope;
  const route = resolvePickerRoute(projectId, projects, primaryHostId, hosts);
  const pickerRouting = route && projectId !== null && route.fromProject ? { kind: "project" as const, projectId }
    : route ? { kind: "host" as const, hostId: route.hostId } : undefined;
  const own = (projectId === null ? settings.all : settings.projects[projectId] ?? {}) as Partial<Record<Phase, Row>>;
  const effective = (phase: Phase): { row: Row; inherited: boolean } =>
    own[phase] !== undefined || projectId === null ? { row: own[phase], inherited: false }
      : { row: settings.all[phase] as Row, inherited: isSaved(settings.all[phase] as Row) };

  async function save(rowKey: string, targets: Phase[], selection: SavedPreference | null) {
    setError(undefined);
    busyRef.current = true;
    setBusy(true);
    try {
      await rpc.call("savePreferences", { projectId, phases: targets, selection });
      setPending(previous => Object.fromEntries(Object.entries(previous).filter(([key]) =>
        !targets.some(phase => key === `${scope}|${phase}`))));
    } catch (error) {
      setError(String(error));
    } finally {
      await reload();
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function choose(rowKey: string, targets: Phase[]) {
    setError(undefined);
    busyRef.current = true;
    setBusy(true);
    try {
      if (!route) throw new Error("No connected machine can supply models.");
      const providers = await sdk.providers.list({ hostId: route.hostId });
      let initial: SavedPreference | undefined;
      for (const provider of providers.filter(provider => provider.available)) {
        const catalog = await sdk.providers.models({ hostId: route.hostId, providerId: provider.id, ...(projectId !== null ? { projectId } : {}) });
        const model = catalog.models.find(model => model.isDefault) ?? catalog.models[0];
        if (model) {
          initial = { provider: provider.id, model: model.model, reasoningLevel: model.defaultReasoningEffort };
          break;
        }
      }
      if (!initial) throw new Error("BB found no available models. Retry when a provider is available.");
      await rpc.call("savePreferences", { projectId, phases: targets, selection: initial });
    } catch (error) {
      setError(String(error));
    } finally {
      await reload();
      busyRef.current = false;
      setBusy(false);
    }
  }

  function picker(rowKey: string, targets: Phase[], saved: SavedPreference, inherited: boolean) {
    const key = `${scope}|${rowKey}`;
    return <div
      className={inherited ? "opacity-60" : undefined}
      onPointerDownCapture={() => armed.current.arm(key)}
      onKeyDownCapture={() => armed.current.arm(key)}
    >
      <ProviderModelPicker value={toValue(saved)} routing={pickerRouting} disabled={busy} onChange={value => {
        const selection = toSaved(value);
        if (armed.current.consume(key)) return void save(rowKey, targets, selection);
        // Unarmed: BB replaced the value on its own, or echoed a pick that is still being saved. An inherited
        // or All phases value is not this row's to change; a differing replacement of this row's own saved
        // value waits for the user to pick.
        if (busyRef.current || inherited || targets.length > 1) return;
        const rows = (projectId === null ? settingsRef.current.all : settingsRef.current.projects[projectId] ?? {}) as Partial<Record<Phase, Row>>;
        const current = rows[targets[0]];
        if (!isSaved(current) || sameRecord(current, selection)) return;
        setPending(previous => {
          // The picker re-emits on every render while the value differs, so an unchanged warning must not re-render.
          const known = previous[key];
          if (known && sameRecord(known.saved, current) && sameRecord(known.replacement, selection)) return previous;
          return { ...previous, [key]: { saved: current, replacement: selection } };
        });
      }} />
    </div>;
  }

  function control(rowKey: string, targets: Phase[], row: Row, inherited: boolean, differs = false) {
    const clear = (isSaved(row) && !inherited) || (row && "error" in row) || differs;
    return <>
      {isSaved(row) ? picker(rowKey, targets, row, inherited)
        : <>
          {!(row && "error" in row) && <span className="text-sm text-subtle-foreground">Starting thread</span>}
          {!(row && "error" in row) && <button type="button" disabled={busy || loading}
            onClick={() => void choose(rowKey, targets)}>Choose</button>}
        </>}
      {clear && <button type="button" aria-label={`Clear ${rowKey}`} disabled={busy}
        onClick={() => void save(rowKey, targets, null)}>x</button>}
    </>;
  }

  const effectives = phases.map(phase => effective(phase));
  const first = effectives[0].row;
  const allSame = isSaved(first) && effectives.every(({ row }) => isSaved(row) && sameRecord(row, first));
  const representative = allSame ? first : isSaved(first) ? first : undefined;
  const overrideCount = (id: string) => Object.keys(settings.projects[id] ?? {}).length;
  const known = new Set(projects.map(project => project.id));
  const scopes = [...projects, ...Object.keys(settings.projects).filter(id => !known.has(id)).map(id => ({ id, name: id }))];

  return <SettingsList dividers={false}>
    {loading && <SettingsListMessage>Loading phase choices…</SettingsListMessage>}
    {(error || readError) && <SettingsListMessage tone="error">{error ?? readError}</SettingsListMessage>}
    <SettingsListItem title="Scope" control={<Select value={scope} onValueChange={setScope}>
      <SelectTrigger className={SETTINGS_INLINE_SELECT_CLASS} aria-label="Scope"><SelectValue /></SelectTrigger>
      <SelectContent align="end">
        <SelectItem value={ALL}>All projects</SelectItem>
        {scopes.map(project => <SelectItem key={project.id} value={project.id}>
          {project.name}{overrideCount(project.id) ? ` (${overrideCount(project.id)})` : ""}
        </SelectItem>)}
      </SelectContent>
    </Select>} />
    {!loading && <SettingsListMessage>{route ? `Models from ${route.name}` : "No connected machine can supply models"}</SettingsListMessage>}
    <SettingsListItem title="All phases" meta={[allSame || !effectives.some(({ row }) => row) ? null : "Phases differ"]}
      control={control("All phases", [...phases], representative, effectives.every(({ inherited }) => inherited),
        !allSame && effectives.some(({ row, inherited }) => isSaved(row) && !inherited))}>
      {phases.map((phase, index) => {
        const { row, inherited } = effectives[index];
        const warning = pending[`${scope}|${phase}`];
        return <SettingsListItem key={phase} title={phase}
          meta={[inherited ? "from All projects" : null]}
          error={row && "error" in row ? row.error : warning
            ? `Saved ${describe(warning.saved)} is no longer available. BB would use ${describe(warning.replacement)}. Pick a model to replace it.`
            : undefined}
          control={control(phase, [phase], row, inherited)} />;
      })}
    </SettingsListItem>
  </SettingsList>;
}

const reasonLabels: Record<CloseoutRow["reason"], string> = {
  decision: "Waiting for your decision",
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

// Passive view of saved Loop records. Status stays authoritative, and any action goes through the CLI.
function CloseoutBanner() {
  const scope = useComposer().scope;
  const threadId = "threadId" in scope ? scope.threadId : undefined;
  const query = useRpcQuery<typeof closeoutContract, "closeout">({ contract: closeoutContract, method: "closeout", input: { threadId: threadId ?? "" }, enabled: !!threadId });
  const rows = query.data?.rows;
  if (!threadId || query.error || !rows?.length) return null;
  return (
    <CollapsibleStackCard
      label="OpenSpec Loop"
      icon="GitPullRequest"
      title={rows.length === 1 ? "1 open change" : rows.length + " open changes"}
      isActive={rows.some(row => row.reason === "decision")}
    >
      <ul className="m-0 list-none space-y-1 p-0 text-sm">
        {rows.map(row => (
          <li key={row.id}>
            <span className="font-medium">{row.change}</span>
            {" · "}{reasonLabels[row.reason]}
            <div className="text-muted-foreground">
              In this parent, run <code className="break-all">bb openspec-loop status {row.id} --json</code>
            </div>
          </li>
        ))}
      </ul>
    </CollapsibleStackCard>
  );
}

export default definePluginApp(app => {
  app.composer.customize({
    id: "openspec-loop-closeout",
    scopes: ["thread"],
    banners: [
      { id: "active-runs", chrome: "bare", component: LoopProgressBanner },
      { id: "closeout", chrome: "bare", component: CloseoutBanner },
    ],
  });
  app.slots.messageDirective({ id: loopPreviewId, component: LoopPreview });
  app.slots.experimental_tab({
    id: loopRunTabId, context: { kind: "thread" }, availability: "action",
    title: "OpenSpec Loop run", icon: "Workflow", component: LoopRunPanel, layout: "flush",
  });
  app.slots.settingsSection({
    id: "phase-models",
    title: "Phase models",
    description: "Choices apply to new handoffs, per project or for all projects on this BB server. Loop uses provider, model and reasoning level. A speed tier is saved and shown but not yet used by Loop workers.",
    component: PhaseSettings,
  });
});
