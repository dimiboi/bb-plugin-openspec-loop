# Documentation by audience and task

## Context

Operators need guidance at the point of a decision. Contributors and agents need the code and tests that establish the behavior.

## Goals / Non-Goals

Keep the README useful on first contact. Retain the details needed to diagnose failures and protect checkout ownership. Keep workflow code, public contracts and historical records unchanged. Correct the parent skill where its guidance differs from the implementation.

## Decisions

Use the README as the navigation hub. Link task guides to precise reference entries. Keep the contributor workflow in CONTRIBUTING and concise working rules in AGENTS. Compare commands, runtime prerequisites and outcomes to their source and fixtures. Retain established paths, linked headings and canonical requirement coverage.

## Risks / Trade-offs

The parent skill previously promised that strict Verify requests could never submit ineligible work. The coordinator harness shows that a reservation expiring before dispatch can instead launch Review. We expect explicit binding guidance to keep parents on the status path in this case. An ordinary delivery where a parent uses strict resume on an unbound reservation despite this guidance would disprove that expectation. Leave model behavior unverified until that path occurs.

Moving material can break links or lose a recovery condition. Run the documentation tests and ask a fresh reviewer to walk through setup, normal delivery, escalation and closeout.
