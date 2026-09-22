import type { EventTask } from "./types";

const clamp = (value: number): number => Math.max(0, Math.min(100, Math.round(value)));

export function taskTracksProgress(task: Pick<EventTask, "trackProgress">): boolean {
  return task.trackProgress === true;
}

/** Subtask weights are intentionally small and bounded so one malformed payload cannot skew a task. */
export function taskWeight(task: Pick<EventTask, "weight">): number {
  const value = Number(task.weight);
  return Number.isFinite(value) && value > 0 ? Math.max(1, Math.min(100, Math.round(value))) : 1;
}

/** Resolve progress from weighted subtasks when present, otherwise use the task's own progress. */
export function taskProgress(task: EventTask): number {
  const subtasks = task.subtasks?.filter(Boolean) ?? [];
  if (subtasks.length) {
    const totalWeight = subtasks.reduce((sum, subtask) => sum + taskWeight(subtask), 0);
    if (totalWeight > 0) {
      return clamp(subtasks.reduce((sum, subtask) => sum + taskWeight(subtask) * taskProgress(subtask), 0) / totalWeight);
    }
  }
  return clamp(taskTracksProgress(task) && typeof task.progress === "number" ? task.progress : task.done ? 100 : 0);
}

function setTaskProgressValue(task: EventTask, progress: number): EventTask {
  const next = clamp(progress);
  if (task.subtasks?.length) {
    return {
      ...task,
      trackProgress: true,
      progress: undefined,
      done: next >= 100,
      subtasks: task.subtasks.map((subtask) => setTaskProgressValue(subtask, next)),
    };
  }
  return { ...task, trackProgress: true, progress: next, done: next >= 100 };
}

function setTaskCheckedValue(task: EventTask, done: boolean): EventTask {
  return {
    ...task,
    trackProgress: undefined,
    progress: undefined,
    done,
    ...(task.subtasks?.length
      ? { subtasks: task.subtasks.map((subtask) => setTaskCheckedValue(subtask, done)) }
      : {}),
  };
}

function enableTaskProgressTracking(task: EventTask): EventTask {
  if (!task.subtasks?.length) return setTaskProgressValue(task, taskProgress(task));
  const subtasks = task.subtasks.map((subtask) => setTaskProgressValue(subtask, taskProgress(subtask)));
  return {
    ...task,
    trackProgress: true,
    progress: undefined,
    done: subtasks.every((subtask) => taskProgress(subtask) >= 100),
    subtasks,
  };
}

function disableTaskProgressTracking(task: EventTask): EventTask {
  if (!task.subtasks?.length) return setTaskCheckedValue(task, taskProgress(task) >= 100);
  const subtasks = task.subtasks.map((subtask) => setTaskCheckedValue(subtask, taskProgress(subtask) >= 100));
  return {
    ...task,
    trackProgress: undefined,
    progress: undefined,
    done: subtasks.every((subtask) => subtask.done),
    subtasks,
  };
}

export function setTaskProgress(task: EventTask, progress: number): EventTask {
  return setTaskProgressValue(task, progress);
}

export function toggleTaskProgress(task: EventTask): EventTask {
  const complete = taskProgress(task) >= 100;
  return taskTracksProgress(task)
    ? setTaskProgressValue(task, complete ? 0 : 100)
    : setTaskCheckedValue(task, !complete);
}

export function toggleSubtaskProgress(task: EventTask, subtaskId: string): EventTask {
  const tracked = taskTracksProgress(task);
  const subtasks = task.subtasks?.map((subtask) =>
    subtask.id === subtaskId
      ? tracked
        ? setTaskProgressValue(subtask, taskProgress(subtask) >= 100 ? 0 : 100)
        : setTaskCheckedValue(subtask, taskProgress(subtask) < 100)
      : subtask
  );
  if (!subtasks) return task;
  const next = { ...task, trackProgress: tracked || undefined, progress: undefined, subtasks };
  return { ...next, done: subtasks.length > 0 && subtasks.every((subtask) => taskProgress(subtask) >= 100) };
}

export function setSubtaskProgress(task: EventTask, subtaskId: string, progress: number): EventTask {
  const subtasks = task.subtasks?.map((subtask) =>
    subtask.id === subtaskId ? setTaskProgressValue(subtask, progress) : subtask
  );
  if (!subtasks) return task;
  return {
    ...task,
    trackProgress: true,
    progress: undefined,
    done: subtasks.length > 0 && subtasks.every((subtask) => taskProgress(subtask) >= 100),
    subtasks,
  };
}

export function setTaskProgressTracking(task: EventTask, enabled: boolean): EventTask {
  return enabled ? enableTaskProgressTracking(task) : disableTaskProgressTracking(task);
}
