/** Per-project view state that should survive a reload. Contains file names only, never file contents. */
export interface WorkspaceView {
  tab: "preview" | "code" | "terminal";
  mobilePane: "chat" | "workbench";
  activePath: string;
  openPaths: string[];
  previewRunning: boolean;
}

const keyFor = (projectId: string) => "devstudio.view:" + projectId;

export function readWorkspaceView(projectId: string): WorkspaceView | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(keyFor(projectId)) ?? "null") as Partial<WorkspaceView> | null;
    if (!value || typeof value !== "object") return null;
    return {
      tab: value.tab === "code" || value.tab === "terminal" ? value.tab : "preview",
      mobilePane: value.mobilePane === "chat" ? "chat" : "workbench",
      activePath: typeof value.activePath === "string" ? value.activePath : "",
      openPaths: Array.isArray(value.openPaths) ? value.openPaths.filter((path): path is string => typeof path === "string").slice(0, 30) : [],
      previewRunning: value.previewRunning === true,
    };
  } catch {
    return null;
  }
}

export function writeWorkspaceView(projectId: string, view: WorkspaceView) {
  try { window.localStorage.setItem(keyFor(projectId), JSON.stringify(view)); } catch { /* storage may be disabled */ }
}
