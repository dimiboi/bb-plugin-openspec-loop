// Which machine supplies the Phase models catalog, in the order BB places a new thread:
// a project checkout's host, then the primary host, then the first connected persistent host.
export type PickerHost = { id: string; name: string; status: string; type: string };
export type PickerProject = { id: string; sources: { hostId: string; isDefault: boolean }[] };
export type PickerRoute = { hostId: string; name: string; fromProject: boolean };

const listedConnected = (hosts: PickerHost[], id: string) =>
  hosts.find(host => host.id === id && host.status === "connected");

export function resolvePickerRoute(
  projectId: string | null,
  projects: PickerProject[],
  primaryHostId: string | null,
  hosts: PickerHost[],
): PickerRoute | null {
  if (projectId !== null) {
    const project = projects.find(candidate => candidate.id === projectId);
    const source = project?.sources.find(source => source.isDefault) ?? project?.sources[0];
    const host = source && listedConnected(hosts, source.hostId);
    if (host) return { hostId: host.id, name: host.name, fromProject: true };
  }
  const primary = primaryHostId && listedConnected(hosts, primaryHostId);
  if (primary) return { hostId: primary.id, name: primary.name, fromProject: false };
  const first = hosts.find(host => host.status === "connected" && host.type === "persistent");
  return first ? { hostId: first.id, name: first.name, fromProject: false } : null;
}
