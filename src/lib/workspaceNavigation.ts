export const WORKSPACE_NAV_ITEMS = [
  { id: "courses", labelKey: "workspace.courses.title", target: { kind: "workspaceView", value: "list" } },
  { id: "grades", labelKey: "grades.title", target: { kind: "sheet", value: "grades" } },
  { id: "milestones", labelKey: "workspace.milestones.title", target: { kind: "workspaceView", value: "milestones" } },
  { id: "leaderboard", labelKey: "workspace.leaderboard.title", target: { kind: "workspaceView", value: "leaderboard" } },
  { id: "pomodoro", labelKey: "pomodoro.title", target: { kind: "sheet", value: "pomodoro" } },
  { id: "performance", labelKey: "workspace.performance.title", target: { kind: "workspaceView", value: "performance" } },
  { id: "money", labelKey: "workspace.money.title", target: { kind: "tab", value: "money" } },
] as const;

export type WorkspaceNavItem = (typeof WORKSPACE_NAV_ITEMS)[number];
export type WorkspaceView = Extract<WorkspaceNavItem["target"], { kind: "workspaceView" }>["value"];
