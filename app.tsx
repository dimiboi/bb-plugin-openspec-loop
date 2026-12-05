import { useEffect, useRef, useState } from "react";
import {
  definePluginApp,
  experimental_ProviderModelPicker as ProviderModelPicker,
  useRpc,
  useSdk,
  type ExperimentalProviderModelPickerValue,
} from "@get-bb/plugin-sdk/app";
import type { preferencesContract, PhasePreferences, WorkerPreference } from "./src/phase-preferences.ts";
import { phases, type Phase } from "./src/phases.ts";

function PhaseSettings() {
  const rpc = useRpc<typeof preferencesContract>();
  const sdk = useSdk();
  const initialRpc = useRef(rpc);
  const [saved, setSaved] = useState<Partial<PhasePreferences>>({});
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState<string>();
  const [editing, setEditing] = useState<Phase>();
  const [draft, setDraft] = useState<ExperimentalProviderModelPickerValue>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    void initialRpc.current.call("readPreferences").then(value => {
      if (active) setSaved(value);
    }).catch(error => {
      if (active) setReadError(String(error));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  async function edit(phase: Phase, selection?: WorkerPreference | null) {
    setError(undefined);
    setBusy(true);
    try {
      if (selection) {
        setDraft({ providerId: selection.provider, model: selection.model, reasoningLevel: selection.reasoningLevel });
      } else {
        const providers = await sdk.providers.list();
        let initial: ExperimentalProviderModelPickerValue | undefined;
        for (const provider of providers.filter(provider => provider.available)) {
          const catalog = await sdk.providers.models({ providerId: provider.id });
          const model = catalog.models.find(model => model.isDefault) ?? catalog.models[0];
          if (model) {
            initial = { providerId: provider.id, model: model.model, reasoningLevel: model.defaultReasoningEffort };
            break;
          }
        }
        if (!initial) throw new Error("BB found no available models. Retry when a provider is available.");
        setDraft(initial);
      }
      setEditing(phase);
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function save(phase: Phase, selection: WorkerPreference | null) {
    setError(undefined);
    setBusy(true);
    try {
      const updated = await rpc.call("savePreference", { phase, selection });
      setSaved(previous => ({ ...previous, [phase]: updated ?? undefined }));
      setEditing(undefined);
      try {
        setSaved(await rpc.call("readPreferences"));
        setReadError(undefined);
      } catch (error) {
        setReadError(String(error));
      }
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-3">
    {loading && <p role="status">Loading phase choices…</p>}
    {(error || readError) && <p role="alert">{error ?? String(readError)}</p>}
    <ul className="divide-y rounded-md border">
      {phases.map(phase => {
        const selection = saved[phase];
        return <li key={phase} className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div>
            <div className="font-medium">{phase}</div>
            <div className="text-sm break-all">
              {selection ? `${selection.provider} · ${selection.model} · ${selection.reasoningLevel}`
                : readError && selection === undefined ? "Saved choice unavailable" : "Use starting thread"}
            </div>
          </div>
          {editing === phase && draft ? <div className="flex flex-wrap items-center gap-2">
            <ProviderModelPicker value={draft} onChange={setDraft} disabled={busy} />
            <button type="button" disabled={busy} onClick={() => void save(phase, {
              provider: draft.providerId, model: draft.model, reasoningLevel: draft.reasoningLevel,
            })}>Save</button>
            <button type="button" disabled={busy} onClick={() => setEditing(undefined)}>Cancel</button>
          </div> : <div className="flex items-center gap-2">
            <button type="button" aria-label={`Edit ${phase}`} disabled={busy || !!editing || loading}
              onClick={() => void edit(phase, selection)}>Edit</button>
            {(selection || readError) && <button type="button" aria-label={`Clear ${phase}`}
              disabled={busy || !!editing} onClick={() => void save(phase, null)}>Clear</button>}
          </div>}
        </li>;
      })}
    </ul>
  </div>;
}

export default definePluginApp(app => {
  app.slots.settingsSection({
    id: "phase-models",
    title: "Phase models",
    description: "Choices apply to new handoffs in all projects on this BB server. Loop uses provider, model and reasoning level.",
    component: PhaseSettings,
  });
});
