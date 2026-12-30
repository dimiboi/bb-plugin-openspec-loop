import { useId, useRef, useState } from "react";
import { experimental_useQuestionFormHost, type PluginPendingInteractionProps } from "@get-bb/plugin-sdk/app";
import type { z } from "zod";
import { decisionPayload } from "./decision-contract.ts";

const button = "cursor-pointer rounded-md px-3 py-1.5 focus-visible:outline disabled:cursor-default disabled:opacity-50";

export function LoopDecision(props: PluginPendingInteractionProps) {
  const { id, payload } = props.interaction;
  const data = decisionPayload.safeParse(payload).data;
  // BB can replace an interaction in place. A fresh opening needs an empty draft.
  return <DecisionForm key={id + ":" + data?.opening} {...props} data={data} />;
}

function DecisionForm({ data, submit, cancel }: PluginPendingInteractionProps & { data?: z.infer<typeof decisionPayload> }) {
  const { density, promptShownAbove } = experimental_useQuestionFormHost();
  const compact = density === "compact";
  const name = useId();
  const [choice, choose] = useState<string>();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const sent = useRef(false);
  const ready = choice === "" ? !!text.trim() : data?.options.some(option => option.id === choice);

  async function send(action: () => Promise<void>) {
    if (sent.current) return;
    sent.current = true;
    setBusy(true);
    try {
      await action();
    } catch {
      // BB displays its own error below the interaction.
      sent.current = false;
      setBusy(false);
    }
  }

  const dismiss = <button className={button + " hover:bg-accent"} type="button" disabled={busy}
    onClick={() => void send(cancel)}>Cancel</button>;
  if (!data) return <div role="alert">Cannot display this decision. Ask the parent to inspect it. {dismiss}</div>;
  const { opening, options, question, clarification } = data;
  function answer() {
    if (ready && choice !== undefined)
      void send(() => submit(choice === "" ? { opening, text } : { opening, option: choice }));
  }
  const row = (selected: boolean) => "flex cursor-pointer items-start gap-2 rounded-md border " +
    (compact ? "px-2 py-1 " : "px-3 py-2 ") +
    (selected ? "border-primary bg-accent" : "border-border hover:bg-accent");
  return <section data-question-form="" aria-label="OpenSpec Loop decision" aria-busy={busy}
    className={"min-w-0 text-foreground [overflow-wrap:anywhere] " + (compact ? "space-y-1 text-xs" : "space-y-2 text-sm")}>
    <div className={"space-y-2 overflow-y-auto overscroll-contain " + (compact ? "max-h-[36vh]" : "max-h-[48vh]")}>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">{data.phase} · {data.change} · Decision details</summary>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 pt-1">
          <dt>Delivery</dt><dd className="font-mono">{data.handoff}</dd>
          <dt>Run</dt><dd className="font-mono">{data.run}</dd>
          <dt>Attempt</dt><dd className="font-mono">{data.attempt}</dd>
          <dt>Decision</dt><dd className="font-mono">{data.decision}</dd>
        </dl>
      </details>
      <div className="space-y-1 whitespace-pre-wrap">
        {promptShownAbove !== question && <p className="font-medium">{question}</p>}
        <p className="text-xs text-muted-foreground">{data.evidence}</p>
        <p className="text-xs">{data.consequence}</p>
        {clarification && promptShownAbove !== clarification && <p className="font-medium">{clarification}</p>}
      </div>
      <fieldset disabled={busy} className="min-w-0 space-y-1.5">
        <legend className="sr-only">Choose an answer</legend>
        {options.map(option => <label key={option.id} className={row(choice === option.id)}>
          <input type="radio" name={name} value={option.id} checked={choice === option.id}
            onChange={() => choose(option.id)} className="mt-0.5 shrink-0 accent-primary" />
          <span className="min-w-0 whitespace-pre-wrap">
            <span className="font-medium">{option.label}</span>
            {option.id === data.recommended && <span className="ml-2 inline-block rounded bg-surface-recessed px-1.5 text-xs">Recommended</span>}
            <span className="block text-xs text-muted-foreground">{option.consequence}</span>
            {option.id === data.recommended && <span className="block text-xs">{data.rationale}</span>}
          </span>
        </label>)}
        <label className={row(choice === "")}>
          <input type="radio" name={name} value="" checked={choice === ""} onChange={() => choose("")}
            className="mt-0.5 shrink-0 accent-primary" />
          Custom answer
        </label>
        {choice === "" && <textarea aria-label="Your answer" value={text} onInput={event => setText(event.currentTarget.value)}
          rows={compact ? 2 : 3} placeholder="Write your answer…" autoFocus
          className="block w-full resize-y rounded-md border border-border bg-background px-2 py-1.5 focus-visible:outline" />}
      </fieldset>
    </div>
    <div className={"flex items-center justify-end gap-2 text-xs " + (compact ? "" : "font-medium")}>
      {dismiss}
      <button type="button" disabled={busy || !ready} onClick={answer}
        className={button + " bg-primary text-primary-foreground"}>Submit answer</button>
    </div>
  </section>;
}
