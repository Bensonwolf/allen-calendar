import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CalendarDays, CheckCircle2, Pencil } from 'lucide-react';
import { useMemo, useState, type KeyboardEvent, type SyntheticEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTaskActions } from '../../hooks/useActions';
import { addDaysKey, formatClock, formatDayLabel, timestampToDateKey, toDateKey } from '../../lib/date';
import { OTHER_CATEGORY_ID } from '../../lib/defaults';
import { isOverdue, sortForBoard, STATUS_LABEL, TASK_STATUSES } from '../../lib/tasks';
import { useAppStore } from '../../store';
import { useUI } from '../../store/uiStore';
import type { Category, Task, TaskStatus } from '../../types';
import { CategoryTag } from '../ui/primitives';
import { QuickAdd } from './QuickAdd';

const COLUMNS: { status: TaskStatus; english: string; dot: string }[] = [
  { status: 'todo', english: 'To Do', dot: 'bg-slate-400' },
  { status: 'in_progress', english: 'In Progress', dot: 'bg-primary' },
  { status: 'completed', english: 'Done', dot: 'bg-emerald-500' },
];

/** 已完成欄只顯示最上面幾筆，完整清單在「已完成」頁。 */
const DONE_LIMIT = 20;

type ColumnIds = Record<TaskStatus, string[]>;

const isStatus = (id: UniqueIdentifier): id is TaskStatus => (TASK_STATUSES as UniqueIdentifier[]).includes(id);

/** 截止日期標籤：看板卡片上最主要的資訊。 */
function DueChip({ task, now }: { task: Task; now: Date }) {
  if (!task.dueDate) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-faint">
        <CalendarDays size={13} />
        未設定期限
      </span>
    );
  }
  const today = toDateKey(now);
  const done = task.status === 'completed';
  const overdue = isOverdue(task, now);
  const label = `${formatDayLabel(task.dueDate, today)}${task.dueTime ? ` ${task.dueTime}` : ''}`;

  let tone = 'bg-surface2 text-muted';
  if (done) tone = 'bg-surface2 text-faint';
  else if (overdue) tone = 'bg-red-500/10 text-red-600 dark:text-red-400';
  else if (task.dueDate === today) tone = 'bg-primary-soft text-primary';
  else if (task.dueDate === addDaysKey(today, 1)) tone = 'bg-amber-500/10 text-amber-700 dark:text-amber-400';

  return (
    <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums ${tone}`}>
      <CalendarDays size={13} />
      {label}
      {overdue && <span>・已逾期</span>}
    </span>
  );
}

// 編輯按鈕不能觸發拖曳或開啟細節
const stop = (e: SyntheticEvent) => e.stopPropagation();

function CardBody({ task, now, categories, onEdit }: { task: Task; now: Date; categories: Category[]; onEdit?: () => void }) {
  const category = categories.find((c) => c.id === task.categoryId) ?? categories.find((c) => c.id === OTHER_CATEGORY_ID);
  const done = task.status === 'completed';
  return (
    <>
      <div className="flex items-start gap-2">
        <p className={`min-w-0 flex-1 break-words pt-1.5 text-sm leading-snug ${done ? 'text-muted' : 'text-ink'}`}>{task.title}</p>
        <button
          type="button"
          tabIndex={onEdit ? 0 : -1}
          aria-label={`編輯：${task.title}`}
          title="編輯"
          className="icon-btn -mr-1 -mt-1 h-10 w-10 shrink-0"
          onMouseDown={stop}
          onTouchStart={stop}
          onKeyDown={stop}
          onClick={(e) => {
            e.stopPropagation();
            onEdit?.();
          }}
        >
          <Pencil size={20} />
        </button>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <DueChip task={task} now={now} />
        {category && <CategoryTag name={category.name} color={category.color} />}
      </div>
      {done && task.completedAt && (
        <p className="mt-2 flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 size={13} />
          完成於 {formatDayLabel(timestampToDateKey(task.completedAt), toDateKey(now))} {formatClock(task.completedAt)}
        </p>
      )}
    </>
  );
}

const CARD_CLASS =
  'group block w-full cursor-grab rounded-xl border border-line bg-surface p-3 text-left shadow-card transition-colors hover:border-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 active:cursor-grabbing';

function SortableCard({ task, now, categories }: { task: Task; now: Date; categories: Category[] }) {
  const actions = useTaskActions();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });

  // Enter 開啟細節；空白鍵交給拖曳（鍵盤拖曳用方向鍵移動、空白鍵放下）
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' && e.target === e.currentTarget) {
      e.preventDefault();
      actions.open(task);
      return;
    }
    listeners?.onKeyDown?.(e);
  };

  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }}>
      <div
        {...listeners}
        {...attributes}
        onKeyDown={onKeyDown}
        onClick={() => actions.open(task)}
        aria-label={`${task.title}，${STATUS_LABEL[task.status]}。按 Enter 查看細節，按空白鍵拖曳`}
        aria-roledescription="可拖曳的任務卡片"
        className={`${CARD_CLASS} touch-manipulation ${isDragging ? 'opacity-40' : ''}`}
      >
        <CardBody task={task} now={now} categories={categories} onEdit={() => actions.edit(task)} />
      </div>
    </li>
  );
}

function Column({
  status,
  english,
  dot,
  tasks,
  hiddenCount,
  now,
  categories,
  isDragging,
}: {
  status: TaskStatus;
  english: string;
  dot: string;
  tasks: Task[];
  hiddenCount: number;
  now: Date;
  categories: Category[];
  isDragging: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const total = tasks.length + hiddenCount;

  return (
    <section
      aria-label={STATUS_LABEL[status]}
      className={`flex min-w-0 flex-col rounded-2xl border p-2.5 transition-colors ${
        isOver ? 'border-primary bg-primary-soft/60' : isDragging ? 'border-dashed border-line bg-surface2/70' : 'border-transparent bg-surface2/70'
      }`}
    >
      <header className="flex items-center gap-2 px-1.5 pb-2.5 pt-1">
        <span className={`h-2 w-2 rounded-full ${dot}`} />
        <h2 className="text-sm font-semibold">{STATUS_LABEL[status]}</h2>
        <span className="text-xs text-faint">{english}</span>
        <span className="ml-auto rounded-full bg-surface px-2 py-0.5 text-xs font-medium tabular-nums text-muted">{total}</span>
      </header>

      {status === 'todo' && (
        <div className="pb-2.5">
          <QuickAdd date={toDateKey(now)} placeholder="新增今天的任務" />
        </div>
      )}

      <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="flex min-h-[96px] flex-col gap-2">
          {tasks.map((t) => (
            <SortableCard key={t.id} task={t} now={now} categories={categories} />
          ))}
          {tasks.length === 0 && (
            <li className="flex min-h-[96px] items-center justify-center rounded-xl border border-dashed border-line px-3 text-center text-xs text-faint">
              {isDragging ? '拖到這裡' : status === 'todo' ? '沒有要做的任務' : status === 'in_progress' ? '把正在做的任務拖到這裡' : '完成的任務會出現在這裡'}
            </li>
          )}
        </ul>
      </SortableContext>

      {hiddenCount > 0 && (
        <Link to="/completed" className="mt-2 block rounded-lg px-2 py-1.5 text-center text-xs font-medium text-primary hover:bg-surface">
          查看全部 {total} 件已完成
        </Link>
      )}
    </section>
  );
}

/** Jira 風格的看板：要做／進行中／已完成，可拖曳卡片改變狀態，也可在同一欄上下排序。 */
export function TaskBoard({ now, categoryId }: { now: Date; categoryId: string }) {
  const tasks = useAppStore((s) => s.tasks);
  const categories = useAppStore((s) => s.categories);
  const [activeId, setActiveId] = useState<string | null>(null);

  const sensors = useSensors(
    // 滑鼠移動 6px 以上才算拖曳，所以單純點擊仍會開啟細節
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // 手機長按 200ms 才開始拖曳，避免和捲動衝突
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const { columnIds, hidden, byId } = useMemo(() => {
    const visible = categoryId ? tasks.filter((t) => t.categoryId === categoryId) : tasks;
    // 已完成欄沒手動排過的，最近完成的在上面
    const newestDone = (a: Task, b: Task) => ((a.completedAt ?? '') < (b.completedAt ?? '') ? 1 : -1);
    const done = sortForBoard(visible.filter((t) => t.status === 'completed'), newestDone);
    return {
      columnIds: {
        todo: sortForBoard(visible.filter((t) => t.status === 'todo')).map((t) => t.id),
        in_progress: sortForBoard(visible.filter((t) => t.status === 'in_progress')).map((t) => t.id),
        completed: done.slice(0, DONE_LIMIT).map((t) => t.id),
      } satisfies ColumnIds,
      hidden: { todo: 0, in_progress: 0, completed: Math.max(0, done.length - DONE_LIMIT) } satisfies Record<TaskStatus, number>,
      byId: new Map(tasks.map((t) => [t.id, t])),
    };
  }, [tasks, categoryId]);

  const ids = columnIds;
  const activeTask = activeId ? byId.get(activeId) : undefined;

  /** 找出某個 id（欄位或卡片）屬於哪一欄。 */
  const columnOf = (id: UniqueIdentifier, from: ColumnIds): TaskStatus | undefined =>
    isStatus(id) ? id : TASK_STATUSES.find((s) => from[s].includes(String(id)));

  const onDragStart = (e: DragStartEvent) => setActiveId(String(e.active.id));

  // 拖曳中不搬動其他欄位的卡片（手機上欄位是上下排的，搬動會讓欄位位置跳動、放錯欄），放下時才決定位置
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveId(null);
    const task = byId.get(String(active.id));
    if (!task || !over) return;
    const from = columnOf(active.id, columnIds);
    const to = columnOf(over.id, columnIds);
    if (!from || !to) return;
    const overId = String(over.id);
    let ordered: string[];
    if (from === to) {
      // 同一欄上下移動；放在欄位空白處就排到最後
      const list = columnIds[to];
      const toIndex = isStatus(over.id) ? list.length - 1 : list.indexOf(overId);
      ordered = arrayMove(list, list.indexOf(task.id), toIndex);
    } else {
      // 拖到別欄：放在指到的那張卡片的位置；指到欄位空白處就放最後
      const list = columnIds[to];
      const at = isStatus(over.id) ? list.length : list.indexOf(overId);
      ordered = [...list.slice(0, at), task.id, ...list.slice(at)];
    }
    if (to === task.status && ordered.join() === columnIds[to].join()) return;
    const next = useAppStore.getState().moveTaskOnBoard(task.id, to, ordered);
    if (next && to !== task.status) useUI.getState().toast(`已將「${next.title}」移到${STATUS_LABEL[to]}`);
  };

  const onDragCancel = () => setActiveId(null);

  // 螢幕報讀器的中文提示（預設是英文且會念出任務 id）
  const titleOf = (id: UniqueIdentifier) => byId.get(String(id))?.title ?? '任務';
  const whereOf = (id: UniqueIdentifier) => {
    const col = columnOf(id, ids);
    return col ? `${STATUS_LABEL[col]}欄` : '';
  };
  const announcements = {
    onDragStart: ({ active }: { active: { id: UniqueIdentifier } }) => `開始拖曳「${titleOf(active.id)}」`,
    onDragOver: ({ active, over }: { active: { id: UniqueIdentifier }; over: { id: UniqueIdentifier } | null }) =>
      over ? `「${titleOf(active.id)}」移到${whereOf(over.id)}` : `「${titleOf(active.id)}」不在任何欄位上`,
    onDragEnd: ({ active, over }: { active: { id: UniqueIdentifier }; over: { id: UniqueIdentifier } | null }) =>
      over ? `已放下「${titleOf(active.id)}」` : `已取消拖曳「${titleOf(active.id)}」`,
    onDragCancel: ({ active }: { active: { id: UniqueIdentifier } }) => `已取消拖曳「${titleOf(active.id)}」`,
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={onDragCancel}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: '按空白鍵拿起卡片，用方向鍵移動，再按空白鍵放下；按 Esc 取消。按 Enter 查看細節。' },
      }}
    >
      <div className="grid items-start gap-3 md:grid-cols-3">
        {COLUMNS.map((c) => (
          <Column
            key={c.status}
            status={c.status}
            english={c.english}
            dot={c.dot}
            tasks={ids[c.status].map((id) => byId.get(id)).filter((t): t is Task => !!t)}
            hiddenCount={hidden[c.status]}
            now={now}
            categories={categories}
            isDragging={!!activeTask}
          />
        ))}
      </div>
      <DragOverlay dropAnimation={{ duration: 160, easing: 'ease-out' }}>
        {activeTask && (
          <div className={`${CARD_CLASS} rotate-1 cursor-grabbing border-primary shadow-pop`}>
            <CardBody task={activeTask} now={now} categories={categories} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
