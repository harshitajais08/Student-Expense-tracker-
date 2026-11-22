export interface Task {
  id: string;
  text: string;
  createdAt: string;
}

export interface HistoryEntry extends Task {
  completedAt: string;
}

export interface AppState {
  tasks: Task[];
  history: HistoryEntry[];
}
