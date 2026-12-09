import type { DateKey, Priority, Task, TaskStatus } from '../types';
import { addDaysKey, combineDateTime, fromDateKey, timestampToDateKey, toDateKey } from './date';

export const PRIORITY_ORDER: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
export const PRIORITY_LABEL: Record<Priority, string> = { high: '高', medium: '中', low: '低' };
export const PRIORITIES: Priority[] = ['high', 'medium', 'low'];

export const TASK_STATUSES: TaskStatus[] = ['todo', 'in_progress', 'completed'];
export const STATUS_LABEL: Record<TaskStatus, string> = { todo: '要做', in_progress: '進行中', completed: '已完成' };

/** 尚未完成（要做或進行中）。 */
export function isOpenTask(task: Pick<Task, 'status'>): boolean {
  return task.status !== 'completed';
}

export type TaskFilter = 'all' | 'today' | 'tomorrow' | 'next7' | 'overdue' | 'completed';
export type TaskSort = 'priority' | 'dueDate' | 'createdAt';

export const FILTER_LABEL: Record<TaskFilter, string> = {
  all: '全部任務',
  today: '今天',
  tomorrow: '明天',
  next7: '未來 7 天',
  overdue: '已逾期',
  completed: '已完成',
};

/**
 * 任務的截止瞬間。
 * - 有時間：該日期時間。
 * - 只有日期：當天結束（隔天 00:00）。
 * - 沒有日期：null（永不逾期）。
 */
export function getTaskDeadline(task: Pick<Task, 'dueDate' | 'dueTime'>): Date | null {
  if (!task.dueDate) return null;
  if (task.dueTime) return combineDateTime(task.dueDate, task.dueTime);
  return fromDateKey(addDaysKey(task.dueDate, 1));
}

export function isOverdue(task: Task, now: Date): boolean {
  if (!isOpenTask(task)) return false;
  const deadline = getTaskDeadline(task);
  if (!deadline) return false;
  return task.dueTime ? now.getTime() > deadline.getTime() : now.getTime() >= deadline.getTime();
}

/**
 * 「今日任務」的歸屬規則：
 * 1. 截止日期是今天的任務（不論是否完成）。
 * 2. 在今天完成的任務（例如今天補完的逾期任務、提前完成的任務、沒有日期的任務）。
 */
export function isTodayTask(task: Task, today: DateKey): boolean {
  if (task.dueDate === today) return true;
  return task.status === 'completed' && !!task.completedAt && timestampToDateKey(task.completedAt) === today;
}

function compareNullableLast(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

function compareByDue(a: Task, b: Task): number {
  return compareNullableLast(a.dueDate, b.dueDate) || compareNullableLast(a.dueTime, b.dueTime);
}

export function sortTasks(tasks: Task[], sort: TaskSort = 'priority'): Task[] {
  const list = [...tasks];
  list.sort((a, b) => {
    // 尚未完成的任務永遠排在已完成之前
    if (isOpenTask(a) !== isOpenTask(b)) return isOpenTask(a) ? -1 : 1;
    const byPriority = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
    const byCreated = a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
    if (sort === 'dueDate') return compareByDue(a, b) || byPriority || byCreated;
    if (sort === 'createdAt') return -byCreated || byPriority;
    return byPriority || compareByDue(a, b) || byCreated;
  });
  return list;
}

export interface TaskQuery {
  filter: TaskFilter;
  categoryId?: string | null;
  priority?: Priority | null;
  /** 在非「已完成」篩選中是否包含已完成任務 */
  showCompleted?: boolean;
}

export function filterTasks(tasks: Task[], query: TaskQuery, now: Date): Task[] {
  const today = toDateKey(now);
  const tomorrow = addDaysKey(today, 1);
  const weekEnd = addDaysKey(today, 7);
  const { filter, categoryId, priority, showCompleted = true } = query;

  return tasks.filter((t) => {
    if (categoryId && t.categoryId !== categoryId) return false;
    if (priority && t.priority !== priority) return false;
    if (filter === 'completed') return t.status === 'completed';
    if (filter === 'overdue') return isOverdue(t, now);
    if (t.status === 'completed' && !showCompleted) return false;
    switch (filter) {
      case 'today':
        return t.dueDate === today;
      case 'tomorrow':
        return t.dueDate === tomorrow;
      case 'next7':
        return t.dueDate !== null && t.dueDate >= today && t.dueDate <= weekEnd;
      default:
        return true;
    }
  });
}

/** 改變任務狀態：變成已完成時記錄 completedAt，離開已完成時清除。狀態沒變時原樣回傳。 */
export function setTaskStatus(task: Task, status: TaskStatus, now: Date): Task {
  if (task.status === status) return task;
  const iso = now.toISOString();
  // 換欄時拿掉舊欄位的手動順序，避免在新欄位排到奇怪的位置
  const { boardOrder: _old, ...rest } = task;
  return { ...rest, status, completedAt: status === 'completed' ? iso : null, updatedAt: iso };
}

/** 勾選框：未完成（要做或進行中）→ 已完成；已完成 → 要做。 */
export function toggleTaskStatus(task: Task, now: Date): Task {
  return setTaskStatus(task, task.status === 'completed' ? 'todo' : 'completed', now);
}

const byDueThenCreated = (a: Task, b: Task) =>
  compareByDue(a, b) || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);

/**
 * 看板欄位內的排序：
 * 1. 手動拖曳排過的（有 boardOrder）依使用者排的順序在上面
 * 2. 其餘依 fallback（預設：截止日期時間，沒有日期的排最後，再依建立時間）
 */
export function sortForBoard(tasks: Task[], fallback: (a: Task, b: Task) => number = byDueThenCreated): Task[] {
  return [...tasks].sort((a, b) => {
    const ao = a.boardOrder;
    const bo = b.boardOrder;
    if (ao !== undefined && bo !== undefined) return ao - bo || fallback(a, b);
    if (ao !== undefined) return -1;
    if (bo !== undefined) return 1;
    return fallback(a, b);
  });
}

/** 看板上由上到下的任務 id → boardOrder（0, 1, 2…）。 */
export function boardOrderFor(orderedIds: string[]): Map<string, number> {
  return new Map(orderedIds.map((id, i) => [id, i]));
}

export interface DayStats {
  total: number;
  done: number;
  remaining: number;
  /** 0–100 的整數；沒有任務時為 0（不會是 NaN） */
  percent: number;
}

export function getCompletionPercent(done: number, total: number): number {
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

export function getDayStats(tasks: Task[], today: DateKey): DayStats {
  const todays = tasks.filter((t) => isTodayTask(t, today));
  const done = todays.filter((t) => t.status === 'completed').length;
  return {
    total: todays.length,
    done,
    remaining: todays.length - done,
    percent: getCompletionPercent(done, todays.length),
  };
}

export function groupTasksByDate(tasks: Task[]): Map<DateKey, Task[]> {
  const map = new Map<DateKey, Task[]>();
  for (const t of tasks) {
    if (!t.dueDate) continue;
    const list = map.get(t.dueDate);
    if (list) list.push(t);
    else map.set(t.dueDate, [t]);
  }
  for (const [key, list] of map) map.set(key, sortTasks(list, 'priority'));
  return map;
}
