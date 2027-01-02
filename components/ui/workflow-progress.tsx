// Vendored from the BB 0.52.0 plugin registry. See LICENSES/BB-WORKFLOWS.txt and NOTICE.
// Trimmed to the status pill: the progress and phase strip components were removed because Loop never renders them.
import { Icon, type IconName } from "./icon";
import { cn } from "../../lib/utils";

export type WorkflowStatusPillState =
  | "queued"
  | "completed"
  | "failed"
  | "cancelled";

const STATUS_PILL: Record<
  WorkflowStatusPillState,
  { label: string; className: string; icon: IconName | null }
> = {
  queued: {
    label: "Queued",
    className: "bg-surface-recessed text-muted-foreground",
    icon: null,
  },
  completed: {
    label: "Complete",
    className: "bg-success/10 text-success",
    icon: "Check",
  },
  failed: {
    label: "Failed",
    className: "bg-destructive/10 text-destructive-text",
    icon: "X",
  },
  cancelled: {
    label: "Cancelled",
    className: "bg-surface-recessed text-subtle-foreground",
    icon: "Pause",
  },
};

export function WorkflowStatusPill({
  state,
  className,
}: {
  state: WorkflowStatusPillState;
  className?: string;
}) {
  const entry = STATUS_PILL[state];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-2xs font-medium",
        entry.className,
        className,
      )}
    >
      {entry.icon === null ? (
        <span
          className="size-1.5 shrink-0 rounded-full bg-muted-foreground/50"
          aria-hidden="true"
        />
      ) : (
        <Icon
          name={entry.icon}
          className="size-3 shrink-0"
          aria-hidden="true"
        />
      )}
      {entry.label}
    </span>
  );
}
