import { z } from "zod";
import { phases } from "./phases.ts";

export const decisionRendererId = "openspec-loop-decision";
const text = z.string().regex(/\S/);
const target = { handoff: text, run: text, attempt: text, decision: text };
const option = z.strictObject({ id: text, label: text, consequence: text });
const proposal = z.strictObject({
  options: z.array(option).min(2), recommended: text, rationale: text,
  receipt: text.optional(), clarification: text.optional(),
});
export type Proposal = z.infer<typeof proposal>;

function validChoices({ options, recommended, receipt, clarification }: Proposal) {
  return !!receipt === !!clarification && options.some(item => item.id === recommended) &&
    new Set(options.map(item => item.id.trim())).size === options.length &&
    new Set(options.map(item => item.label.trim())).size === options.length;
}

// Keep an object at the tool boundary. Reopening takes no new content.
export const decisionInput = z.strictObject({ ...target, ...proposal.partial().shape, reopen: text.optional() })
  .refine(({ handoff, run, attempt, decision, reopen, ...content }) => reopen
    ? Object.keys(content).length === 0 : proposal.refine(validChoices).safeParse(content).success,
  "Supply distinct options, recommended id and rationale. Pair a clarification with its prior receipt. For recovery supply only reopen and the target.");

export const decisionPayload = z.strictObject({
  ...target, ...proposal.shape, opening: text, change: text, phase: z.enum(phases), call: text,
  question: text, evidence: text, consequence: text,
}).refine(validChoices);

export const decisionSubmission = z.union([
  z.strictObject({ opening: text, option: text }),
  z.strictObject({ opening: text, text }),
]);
