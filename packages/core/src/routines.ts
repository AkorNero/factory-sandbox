import { nextPosition } from './commands.ts';
import { minutesOf } from './dates.ts';
import { routineCopyId } from './ids.ts';
import { itemContext } from './queries.ts';
import type { Changes, Command, DateStr, EventRow, Now, RoutineRow, State, TaskRow, TimeStr } from './types.ts';
import { noChanges } from './types.ts';

/**
 * Routines: a saved bundle of Events, Tasks, Sub-tasks and the Placements between them, added to a day by hand.
 * The bundle is stored as JSON text in `routines.body`. Nothing links a day's rows back to the Routine they came from.
 */

/** An Event of a Routine: a time of day and a length, no date. `key` ties Placements to it inside the body. */
export interface RoutineEvent {
  key: string;
  title: string;
  start: TimeStr;
  minutes: number;
}
export interface RoutineSubtask {
  title: string;
  /** The key of the Routine Event it is placed in; null when Unplaced. */
  event: string | null;
}
/** A Task of a Routine. One with Sub-tasks has no Placement of its own (`event` is null). */
export interface RoutineTask {
  title: string;
  event: string | null;
  subtasks: RoutineSubtask[];
}
export interface RoutineBody {
  events: RoutineEvent[];
  tasks: RoutineTask[];
}

export interface RoutineSummary {
  id: string;
  name: string;
  /** "N Events · M Tasks": a Task with Sub-tasks counts once. */
  events: number;
  tasks: number;
}

export const bodyOf = (routine: RoutineRow): RoutineBody => {
  try {
    const body = JSON.parse(routine.body) as Partial<RoutineBody>;
    return { events: body.events ?? [], tasks: body.tasks ?? [] };
  } catch {
    return { events: [], tasks: [] };
  }
};

/** Newest use first; ties (and never used) in alphabetical order. */
export function routineList(state: State): RoutineSummary[] {
  const sorted = [...state.routines].sort(
    (a, b) => (b.last_used_at ?? '').localeCompare(a.last_used_at ?? '') || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  return sorted.map((r) => {
    const body = bodyOf(r);
    return { id: r.id, name: r.name, events: body.events.length, tasks: body.tasks.length };
  });
}

/** What of a day can go into a Routine: its Events, and the Tasks and Sub-tasks whose effective day it is. */
function dayContents(state: State, date: DateStr) {
  const c = itemContext(state, '');
  const events = [...c.events.values()]
    .filter((e) => e.date === date)
    .sort((a, b) => a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time) || a.id.localeCompare(b.id));
  const onDay = c.live
    .filter((t) => c.subtasksOf(t.id).length === 0 && !t.skipped_at && c.effectiveDay(t) === date)
    .sort((a, b) => a.position - b.position);
  // a recurring Task (and its Sub-tasks) is never saved: the Recurrence already brings it
  const isRecurring = (t: TaskRow) => !!(t.parent_id ? c.byId.get(t.parent_id) : t)?.series_id;
  return { c, events, items: onDay.filter((t) => !isRecurring(t)), recurring: onDay.filter(isRecurring) };
}

function bodyFrom(state: State, date: DateStr, eventIds: string[], itemIds: string[]): RoutineBody {
  const { c, events, items } = dayContents(state, date);
  const keys = new Map<string, string>();
  const chosenEvents = events
    .filter((e) => eventIds.includes(e.id))
    .map((e, i): RoutineEvent => {
      keys.set(e.id, `e${i + 1}`);
      return { key: `e${i + 1}`, title: e.title, start: e.start_time, minutes: minutesOf(e.end_time) - minutesOf(e.start_time) };
    });
  const placement = (t: TaskRow) => (t.event_id ? (keys.get(t.event_id) ?? null) : null);
  const tasks: RoutineTask[] = [];
  const parents = new Map<string, RoutineTask>();
  for (const t of items.filter((i) => itemIds.includes(i.id))) {
    if (!t.parent_id) {
      tasks.push({ title: t.title, event: placement(t), subtasks: [] });
      continue;
    }
    let parent = parents.get(t.parent_id);
    if (!parent) {
      parent = { title: c.byId.get(t.parent_id)?.title ?? '', event: null, subtasks: [] };
      parents.set(t.parent_id, parent);
      tasks.push(parent);
    }
    parent.subtasks.push({ title: t.title, event: placement(t) });
  }
  return { events: chosenEvents, tasks };
}

/** Names are compared ignoring case and spaces at either end. */
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Why a name cannot be used for a Routine (other than `exceptId`, the one being renamed); null when it can. */
export function routineNameProblem(state: State, name: string, exceptId?: string): string | null {
  if (!name.trim()) return 'Give the Routine a name.';
  if (state.routines.some((r) => r.id !== exceptId && sameName(r.name, name))) return `You already have a Routine called “${name.trim()}”.`;
  return null;
}

const isEmpty = (body: RoutineBody) => body.events.length === 0 && body.tasks.length === 0;

export function saveRoutine(state: State, cmd: Extract<Command, { type: 'saveRoutine' }>, now: Now): Changes {
  const name = cmd.name.trim();
  const body = bodyFrom(state, cmd.date, cmd.eventIds, cmd.itemIds);
  if (routineNameProblem(state, name) || isEmpty(body)) return noChanges();
  const row: RoutineRow = {
    id: cmd.id,
    name,
    body: JSON.stringify(body),
    last_used_at: now,
    created_at: now,
    updated_at: now,
  };
  return { ...noChanges(), inserts: [{ table: 'routines', row }] };
}

export function renameRoutine(state: State, cmd: Extract<Command, { type: 'renameRoutine' }>, now: Now): Changes {
  const routine = state.routines.find((r) => r.id === cmd.id);
  const name = cmd.name.trim();
  if (!routine || name === routine.name || routineNameProblem(state, name, routine.id)) return noChanges();
  return { ...noChanges(), updates: [{ table: 'routines', id: routine.id, set: { name, updated_at: now } }] };
}

export function replaceRoutine(state: State, cmd: Extract<Command, { type: 'replaceRoutine' }>, now: Now): Changes {
  const routine = state.routines.find((r) => r.id === cmd.id);
  const body = bodyFrom(state, cmd.date, cmd.eventIds, cmd.itemIds);
  if (!routine || isEmpty(body)) return noChanges();
  return { ...noChanges(), updates: [{ table: 'routines', id: routine.id, set: { body: JSON.stringify(body), updated_at: now } }] };
}

export function deleteRoutine(state: State, id: string): Changes {
  if (!state.routines.some((r) => r.id === id)) return noChanges();
  return { ...noChanges(), deletes: [{ table: 'routines', id }] };
}

const timeAfter = (start: TimeStr, minutes: number): TimeStr => {
  const end = minutesOf(start) + minutes;
  return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
};

/** Minutes two time ranges share; 0 or less when they only touch or are apart. */
const overlap = (aStart: TimeStr, aEnd: TimeStr, bStart: TimeStr, bEnd: TimeStr) =>
  Math.min(minutesOf(aEnd), minutesOf(bEnd)) - Math.max(minutesOf(aStart), minutesOf(bStart));

/**
 * What adding the Routine to the day would do. A Routine Event matches an Event already on the day with the same
 * name and overlapping times; each Event matches at most once, the pair with the longest overlap first, then the
 * earliest existing start, then the earliest start in the Routine.
 */
function planAdd(state: State, routine: RoutineRow, date: DateStr) {
  const body = bodyOf(routine);
  const existing = state.events.filter((e) => !e.deleted_at && e.date === date);
  const candidates = body.events.flatMap((re) =>
    existing
      .filter((e) => sameName(e.title, re.title))
      .map((e) => ({ re, e, shared: overlap(re.start, timeAfter(re.start, re.minutes), e.start_time, e.end_time) }))
      .filter((c) => c.shared > 0),
  );
  candidates.sort(
    (a, b) =>
      b.shared - a.shared ||
      a.e.start_time.localeCompare(b.e.start_time) ||
      a.re.start.localeCompare(b.re.start) ||
      a.e.id.localeCompare(b.e.id),
  );
  const matched = new Map<string, EventRow>();
  const used = new Set<string>();
  for (const c of candidates) {
    if (matched.has(c.re.key) || used.has(c.e.id)) continue;
    matched.set(c.re.key, c.e);
    used.add(c.e.id);
  }

  // Tasks already there: one existing Task stands for at most one Routine Task
  const live = state.tasks.filter((t) => !t.deleted_at && !t.skipped_at);
  const subtasksOf = (id: string) => live.filter((t) => t.parent_id === id);
  const consumed = new Set<string>();
  const inMatched = (event: string | null) => (event ? matched.get(event)?.id : undefined);
  const alreadyThere = (rt: RoutineTask): TaskRow | undefined => {
    if (!rt.subtasks.length) {
      const eventId = inMatched(rt.event);
      if (!eventId) return undefined;
      return live.find((t) => !consumed.has(t.id) && !t.parent_id && t.event_id === eventId && sameName(t.title, rt.title) && !subtasksOf(t.id).length);
    }
    // a Task with Sub-tasks: only when at least one is placed, and one Task holds all of them
    if (!rt.subtasks.some((s) => s.event)) return undefined;
    return live.find((p) => {
      if (consumed.has(p.id) || p.parent_id || !sameName(p.title, rt.title)) return false;
      const subs = subtasksOf(p.id);
      const took = new Set<string>();
      // placed ones first: an Unplaced one matches a Sub-task anywhere, so it must not take one a placed one needs
      const placedFirst = [...rt.subtasks].sort((a, b) => Number(!a.event) - Number(!b.event));
      return placedFirst.every((rs) => {
        const eventId = rs.event ? inMatched(rs.event) : undefined;
        if (rs.event && !eventId) return false;
        const hit = subs.find((x) => !took.has(x.id) && sameName(x.title, rs.title) && (!rs.event || x.event_id === eventId));
        if (hit) took.add(hit.id);
        return !!hit;
      });
    });
  };
  const skipped: { task: RoutineTask; event: EventRow | null }[] = [];
  const added: RoutineTask[] = [];
  for (const rt of body.tasks) {
    const hit = alreadyThere(rt);
    if (hit) {
      consumed.add(hit.id);
      skipped.push({ task: rt, event: rt.subtasks.length ? null : (matched.get(rt.event!) ?? null) });
    } else added.push(rt);
  }
  const fresh = body.events.filter((re) => !matched.has(re.key));
  return { body, matched, fresh, skipped, added, consumed, existing, nothing: !fresh.length && !added.length };
}

/** An Event's title and times, as the confirmation lists it. */
export interface Slot {
  title: string;
  start: TimeStr;
  end: TimeStr;
}

/** What the confirmation shows before a Routine is added to a day. */
export interface AddPlan {
  routineId: string;
  name: string;
  date: DateStr;
  newEvents: number;
  newTasks: number;
  /** Routine Events that will use an Event already on the day, which keeps its own times. */
  reused: { routine: Slot; existing: Slot }[];
  /** Tasks already there that will not be added; `event` is the reused Event they are in. */
  skipped: { title: string; event: string | null }[];
  /** A new Event overlapping one already on the day. Overlaps never block adding. */
  overlaps: { routine: Slot; existing: Slot }[];
  /** Added Tasks whose name is already on the day elsewhere (a Sub-task counts by its parent's name). */
  sameName: string[];
  /** Everything in the Routine is already there. */
  nothing: boolean;
}

const routineSlot = (re: RoutineEvent): Slot => ({ title: re.title, start: re.start, end: timeAfter(re.start, re.minutes) });
const eventSlot = (e: EventRow): Slot => ({ title: e.title, start: e.start_time, end: e.end_time });

export function addPlan(state: State, routineId: string, date: DateStr): AddPlan | undefined {
  const routine = state.routines.find((r) => r.id === routineId);
  if (!routine) return undefined;
  const p = planAdd(state, routine, date);
  const byStart = (a: EventRow, b: EventRow) => a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time);
  const overlaps = p.fresh.flatMap((re) =>
    [...p.existing]
      .sort(byStart)
      .filter((e) => overlap(re.start, timeAfter(re.start, re.minutes), e.start_time, e.end_time) > 0)
      .map((e) => ({ routine: routineSlot(re), existing: eventSlot(e) })),
  );
  // the names of the Tasks on the day (a Sub-task by its parent), leaving out the ones adding skips
  const { c, items, recurring } = dayContents(state, date);
  const topOf = (t: TaskRow) => (t.parent_id ? c.byId.get(t.parent_id) : t);
  const namesOnDay = [...items, ...recurring].map(topOf).filter((t): t is TaskRow => !!t && !p.consumed.has(t.id));
  return {
    routineId,
    name: routine.name,
    date,
    newEvents: p.fresh.length,
    newTasks: p.added.length,
    reused: p.body.events.filter((re) => p.matched.has(re.key)).map((re) => ({ routine: routineSlot(re), existing: eventSlot(p.matched.get(re.key)!) })),
    skipped: p.skipped.map((s) => ({ title: s.task.title, event: s.event?.title ?? null })),
    overlaps,
    sameName: p.added.filter((rt) => namesOnDay.some((t) => sameName(t.title, rt.title))).map((rt) => rt.title),
    nothing: p.nothing,
  };
}

export function addRoutine(state: State, cmd: Extract<Command, { type: 'addRoutine' }>, now: Now): Changes {
  const routine = state.routines.find((r) => r.id === cmd.id);
  if (!routine) return noChanges();
  const { matched, fresh, added, nothing } = planAdd(state, routine, cmd.date);
  if (nothing) return noChanges();
  let n = 0;
  const nextId = () => routineCopyId(cmd.copyId, ++n);
  let position = nextPosition(state);
  const changes = noChanges();
  changes.updates.push({ table: 'routines', id: routine.id, set: { last_used_at: now, updated_at: now } });
  const eventIds = new Map<string, string>([...matched].map(([key, e]) => [key, e.id]));
  for (const re of fresh) {
    const row: EventRow = {
      id: nextId(),
      title: re.title,
      date: cmd.date,
      start_time: re.start,
      end_time: timeAfter(re.start, re.minutes),
      series_id: null,
      occurrence_date: null,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    };
    eventIds.set(re.key, row.id);
    changes.inserts.push({ table: 'events', row });
  }
  const task = (title: string, parentId: string | null, event: string | null): TaskRow => ({
    id: nextId(),
    parent_id: parentId,
    title,
    date: parentId ? null : cmd.date,
    event_id: event ? (eventIds.get(event) ?? null) : null,
    completed_at: null,
    skipped_at: null,
    carried_over: false,
    carried_on: null,
    carried_from_event_id: null,
    position: position++,
    series_id: null,
    occurrence_date: null,
    series_subtask_key: null,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  });
  for (const rt of added) {
    const parent = task(rt.title, null, rt.subtasks.length ? null : rt.event);
    changes.inserts.push({ table: 'tasks', row: parent });
    for (const sub of rt.subtasks) changes.inserts.push({ table: 'tasks', row: task(sub.title, parent.id, sub.event) });
  }
  return changes;
}

export interface ChecklistItem {
  id: string;
  /** "Parent › Sub-task" for a Sub-task. */
  label: string;
  /** The Event it is placed in on the day; null when Unplaced. */
  eventId: string | null;
  /** Done items are offered too, and saved as open. */
  done: boolean;
}

/** What "Save <day> as a Routine" offers: everything of the day but its recurring Tasks, all ticked to start with. */
export interface SaveChecklist {
  events: (Slot & { id: string; recurring: boolean; items: ChecklistItem[] })[];
  unplaced: ChecklistItem[];
  /** Labels of the recurring Tasks left out, for a note. */
  recurring: string[];
  /** Nothing on the day can be saved. */
  empty: boolean;
}

export function saveChecklist(state: State, date: DateStr): SaveChecklist {
  const { c, events, items, recurring } = dayContents(state, date);
  const label = (t: TaskRow) => (t.parent_id ? `${c.byId.get(t.parent_id)?.title ?? ''} › ${t.title}` : t.title);
  const item = (t: TaskRow): ChecklistItem => ({ id: t.id, label: label(t), eventId: t.event_id, done: !!t.completed_at });
  const eventIds = new Set(events.map((e) => e.id));
  return {
    events: events.map((e) => ({ id: e.id, ...eventSlot(e), recurring: !!e.series_id, items: items.filter((t) => t.event_id === e.id).map(item) })),
    unplaced: items.filter((t) => !t.event_id || !eventIds.has(t.event_id)).map((t) => ({ ...item(t), eventId: null })),
    recurring: recurring.map(label),
    empty: events.length === 0 && items.length === 0,
  };
}

export interface RoutineDetail extends RoutineSummary {
  /** Each Event with the items placed in it, then (event null) the items not placed. */
  groups: { event: Slot | null; items: string[] }[];
}

export function routineDetail(state: State, id: string): RoutineDetail | undefined {
  const routine = state.routines.find((r) => r.id === id);
  if (!routine) return undefined;
  const body = bodyOf(routine);
  const placedIn = (key: string | null) =>
    body.tasks.flatMap((t) =>
      t.subtasks.length ? t.subtasks.filter((s) => s.event === key).map((s) => `${t.title} › ${s.title}`) : t.event === key ? [t.title] : [],
    );
  const loose = placedIn(null);
  return {
    id: routine.id,
    name: routine.name,
    events: body.events.length,
    tasks: body.tasks.length,
    groups: [...body.events.map((re) => ({ event: routineSlot(re), items: placedIn(re.key) })), ...(loose.length ? [{ event: null, items: loose }] : [])],
  };
}
