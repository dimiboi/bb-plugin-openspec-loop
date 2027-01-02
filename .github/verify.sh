#!/usr/bin/env bash
# Run one hosted check with the same entry points contributors use locally.
set -euo pipefail
bb --version
openspec --version

pinned() {
  sh tests/pinned-node.sh "$@"
}

trial() {
  pinned npm run --silent test:trial -- --source . --report "$RUNNER_TEMP/report.json" "$@"
}

case "$1" in
  checklist)
    # CHECKLIST_PARTS narrows the checklist to the listed parts; unset means every part.
    read -r -a parts <<< "${CHECKLIST_PARTS:-full}"
    if [[ ${CHECKLIST_PARTS:-full} == full ]]; then
      parts=(unit typecheck types-check docs-archived build validate)
    fi
    for part in "${parts[@]}"; do
      case "$part" in
        unit) pinned npm test ;;
        docs-test) pinned node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts ;;
        typecheck) pinned npm run typecheck ;;
        types-check) bb plugin types --check ;;
        docs-archived) pinned npm run test:docs:archived ;;
        build) bb plugin build ;;
        validate) openspec validate --all --strict ;;
        *) echo "Unknown checklist part $part" >&2; exit 1 ;;
      esac
    done
    ;;
  harness) pinned npm run test:harness ;;
  stock-*)
    pinned npm run test:stock -- --case "${1#stock-}"
    case "$1" in
      stock-fresh)
        pinned python3 tests/review-integration.py --case review
        pinned python3 tests/review-integration.py --case lost-admission
        pinned python3 tests/review-integration.py --case matching
        ;;
      stock-content) pinned python3 tests/review-integration.py --case conflict ;;
      stock-mode) pinned python3 tests/review-integration.py --case stop ;;
      stock-ownership) pinned npm run test:stock -- --case decision-race --control expired ;;
      stock-verify-only) pinned npm run test:stock -- --case decision-race --control conflict ;;
      stock-verify-fallback) pinned npm run test:stock -- --case decision-race --control denied ;;
      stock-apply-drift) pinned npm run test:stock -- --case decision-race --control rejected ;;
      stock-archive-dispatch) pinned npm run test:stock -- --case decision-uncertain ;;
    esac
    ;;
  trial-greeting)
    trial
    pinned npm run --silent test:trial -- --source . --report "$RUNNER_TEMP/explicit.json" --explicit
    pinned npm run --silent test:trial -- --source . --report "$RUNNER_TEMP/uncertain-apply.json" --uncertain-apply
    pinned npm run --silent test:trial -- --source . --report "$RUNNER_TEMP/repair.json" --repair
    if [[ ${LOOP_RENDERED_DECISION:-0} == 1 ]]; then
      pinned python3 tests/bb_rendered_decision.py --source . --report "$RUNNER_TEMP/rendered-greeting.json" --timeout 300
      pinned python3 tests/bb_rendered_decision.py --source . --report "$RUNNER_TEMP/rendered-uncertain-apply.json" --timeout 300 --uncertain-apply
      pinned python3 tests/bb_rendered_decision.py --source . --report "$RUNNER_TEMP/rendered-repair.json" --timeout 300 --repair
      pinned python3 tests/bb_rendered_decision.py --source . --report "$RUNNER_TEMP/coexist.json" --timeout 300 --coexist
    fi
    ;;
  trial-brief-delivery) trial --brief-delivery ;;
  trial-brief-guidance) trial --brief-guidance-control ;;
  trial-revision-*)
    trial --revision "${1#trial-revision-}"
    case "$1" in
      trial-revision-within) variants=(combined verify) ;;
      trial-revision-beyond) variants=(twice unchanged clean) ;;
      trial-revision-delivered) variants=(eighth) ;;
    esac
    for variant in "${variants[@]}"; do
      pinned npm run --silent test:trial -- --source . --report "$RUNNER_TEMP/$variant.json" --revision "$variant" --timeout 300
    done
    if [[ $1 == trial-revision-within && ${LOOP_RENDERED_DECISION:-0} == 1 ]]; then
      pinned python3 tests/bb_rendered_decision.py --source . --report "$RUNNER_TEMP/rendered-combined.json" --timeout 300 --revision combined
    fi
    ;;
  trial-decisions)
    for mode in idle active cancel lost; do
      pinned npm run --silent test:trial -- --source . --report "$RUNNER_TEMP/$mode.json" --decision "$mode" --timeout 300
    done
    if [[ ${LOOP_RENDERED_DECISION:-0} == 1 ]]; then
      pinned python3 tests/bb_rendered_decision.py --source . --report "$RUNNER_TEMP/rendered-idle.json" --decision idle --timeout 300
    fi
    ;;
  trial-stock-correction)
    trial --same-call-validation
    ;;
  *) echo "Unknown verification check $1" >&2; exit 1 ;;
esac
