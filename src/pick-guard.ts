// A row is armed by a pointer or key press inside its picker (popover included). The press expires, so a
// dismissed popover cannot later authorise a replacement BB emits on its own when the parent re-renders.
export const ARM_MS = 750;

export function createPickGuard(now: () => number = () => performance.now()) {
  const armedAt = new Map<string, number>();
  return {
    arm: (key: string) => void armedAt.set(key, now()),
    // True once per press, only while that press is fresh.
    consume(key: string) {
      const at = armedAt.get(key);
      armedAt.delete(key);
      return at !== undefined && now() - at <= ARM_MS;
    },
  };
}
