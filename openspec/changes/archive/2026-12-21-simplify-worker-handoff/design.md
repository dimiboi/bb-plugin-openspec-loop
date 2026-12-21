# Design

## Context

The stock workflow builds prompts from submission data while Loop already reconstructs evidence for begin. A stock call must return a structured result. The installed plugin SDK exposes skill content and permission modes. Its public surface and the stock CLI expose neither direct phase result submission nor a complete inventory of effective worker write roots.

## Goals / Non-Goals

Reduce worker copying while preserving the existing routing, permissions, settlement and independent checks. No new recovery policy, model judgments in code, migrations or dual protocols.

## Decisions

- Keep bootstrap instructions in the prompt. Build context from the bound handoff at begin. Keep genuine answers separate from automatic revisions. Preserve the refusal diagnostic at source independently of the worker reply and outside clearance authority.
- Let stock read only the typed route encoded in a single opaque receipt. Bind that route to the exact acceptance. Recompute and check the whole receipt from durable facts and live history before granting anything, including on retry. Only a genuinely lost reply can use the existing settled recovery path.
- Use the existing host and BB skill readers at use time to check and supply the pinned content. Admission alone misses changes and a worker digest cannot prove reading.
- Keep BB permission enforcement and the existing scope check where no authoritative replacement exists. The host can check filesystem access but cannot establish worker access to a separate store. Retain available helper failure evidence where only the worker sees it.

## Risks / Trade-offs

- A forged route can suggest a step to stock. Test refusal before any persisted authority, including when history changes during clearance.
- A lost helper exit leaves uncertainty. Keep independent process checks and settled native proof, with observation only after intent.
- The effect on transfer errors remains open until ordinary deliveries exercise this path. If one stalls, inspect the first disagreement between saved result, receipt and clearance.
