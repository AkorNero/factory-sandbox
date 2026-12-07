import { nextPosition } from './commands.ts';
import { addMinutes, minutesOf } from './dates.ts';
import { routineCopyId } from './ids.ts';
import { itemContext } from './queries.ts';
import type { Changes, Command, DateStr, DaySelection, EventRow, Now, RoutineRow, State, TaskRow, TimeStr } from './types.ts';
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

/** An Event's title and times, as the Routine screens list it. */
export interface EventTimes {
  title: string;
  start: TimeStr;
  end: TimeStr;
}

export interface RoutineSummary {
  id: string;
  name: string;
  /** "N Events · M Tasks": a Task with Sub-tasks counts once. */
  events: number;
  tasks: number;
}

const findRoutine = (state: State, id: string) => state.routines.find((r) => r.id === id);

/**
 * The body is synced JSON text written by any device. One that cannot be read counts as an empty Routine rather than
 * failing the whole Routines screen: the list shows it as "0 Events · 0 Tasks", and it can still be replaced or deleted.
 */
export const bodyOf = (routine: RoutineRow): RoutineBody => {
  try {
    const body = JSON.parse(routine.body) as Partial<RoutineBody> | null;
    return { events: Array.isArray(body?.events) ? body.events : [], tasks: Array.isArray(body?.tasks) ? body.tasks : [] };
  } catch {
    return { events: [], tasks: [] };
  }
};

/** Names are compared ignoring case and spaces at either end. */
const namesMatch = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const subtaskLabel = (parentTitle: string, title: string) => `${parentTitle} › ${title}`;

const routineEventTimes = (re: RoutineEvent): EventTimes => ({ title: re.title, start: re.start, end: addMinutes(re.start, re.minutes) });
const eventTimes = (e: EventRow): EventTimes => ({ title: e.title, start: e.start_time, end: e.end_time });

/** Minutes two Events share; 0 or less when they only touch or are apart. */
const overlap = (a: EventTimes, b: EventTimes) => Math.min(minutesOf(a.end), minutesOf(b.end)) - Math.max(minutesOf(a.start), minutesOf(b.start));

const byStart = (a: EventRow, b: EventRow) => a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time) || a.id.localeCompare(b.id);

// ---------------------------------------------------------------------------------------------------------------- list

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

export interface RoutineDetail extends RoutineSummary {
  /** Each Event with the items placed in it, then (event null) the items not placed. */
  groups: { event: EventTimes | null; items: string[] }[];
}

export function routineDetail(state: State, id: string): RoutineDetail | undefined {
  const routine = findRoutine(state, id);
  if (!routine) return undefined;
  const body = bodyOf(routine);
  const placedIn = (key: string | null) =>
    body.tasks.flatMap((t) =>
      t.subtasks.length ? t.subtasks.filter((s) => s.event === key).map((s) => subtaskLabel(t.title, s.title)) : t.event === key ? [t.title] : [],
    );
  const loose = placedIn(null);
  return {
    id: routine.id,
    name: routine.name,
    events: body.events.length,
    tasks: body.tasks.length,
    groups: [...body.events.map((re) => ({ event: routineEventTimes(re), items: placedIn(re.key) })), ...(loose.length ? [{ event: null, items: loose }] : [])],
  };
}

/** Why a name cannot be used for a Routine (other than `exceptId`, the one being renamed); null when it can. */
export function routineNameProblem(state: State, name: string, exceptId?: string): string | null {
  if (!name.trim()) return 'Give the Routine a name.';
  if (state.routines.some((r) => r.id !== exceptId && namesMatch(r.name, name))) return `You already have a Routine called “${name.trim()}”.`;
  return null;
}

// ---------------------------------------------------------------------------------------------------------------- save

/** What of a day can go into a Routine: its Events, and the Tasks and Sub-tasks whose effective day it is. */
function dayContents(state: State, date: DateStr) {
  const c = itemContext(state);
  const events = [...c.events.values()].filter((e) => e.date === date).sort(byStart);
  const onDay = c.live
    .filter((t) => c.subtasksOf(t.id).length === 0 && !t.skipped_at && c.effectiveDay(t) === date)
    .sort((a, b) => a.position - b.position);
  // a recurring Task (and its Sub-tasks) is never saved: the Recurrence already brings it
  const isRecurring = (t: TaskRow) => !!(t.parent_id ? c.byId.get(t.parent_id) : t)?.series_id;
  const label = (t: TaskRow) => (t.parent_id ? subtaskLabel(c.byId.get(t.parent_id)?.title ?? '', t.title) : t.title);
  return { c, events, items: onDay.filter((t) => !isRecurring(t)), recurring: onDay.filter(isRecurring), label };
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
  events: (EventTimes & { id: string; recurring: boolean; items: ChecklistItem[] })[];
  unplaced: ChecklistItem[];
  /** Labels of the recurring Tasks left out, for a note. */
  recurring: string[];
  /** Nothing on the day can be saved. */
  empty: boolean;
}

export function saveChecklist(state: State, date: DateStr): SaveChecklist {
  const { events, items, recurring, label } = dayContents(state, date);
  const item = (t: TaskRow): ChecklistItem => ({ id: t.id, label: label(t), eventId: t.event_id, done: !!t.completed_at });
  return {
    events: events.map((e) => ({ id: e.id, ...eventTimes(e), recurring: !!e.series_id, items: items.filter((t) => t.event_id === e.id).map(item) })),
    unplaced: items.filter((t) => !t.event_id).map(item),
    recurring: recurring.map(label),
    empty: events.length === 0 && items.length === 0,
  };
}

/**
 * What is unticked on the save checklist. Everything else is ticked, so anything that reaches the day while the
 * checklist is open starts ticked like the rest.
 */
export interface Unticked {
  events: string[];
  items: string[];
}
export const noneUnticked = (): Unticked => ({ events: [], items: [] });

const withOrWithout = (ids: string[], changed: string[], add: boolean) =>
  add ? [...new Set([...ids, ...changed])] : ids.filter((id) => !changed.includes(id));

/** Unticking an Event unticks its items; ticking it again ticks all of them. */
export function toggleChecklistEvent(checklist: SaveChecklist, unticked: Unticked, eventId: string): Unticked {
  const items = checklist.events.find((e) => e.id === eventId)?.items.map((i) => i.id) ?? [];
  const untick = !unticked.events.includes(eventId);
  return { events: withOrWithout(unticked.events, [eventId], untick), items: withOrWithout(unticked.items, items, untick) };
}

export function toggleChecklistItem(unticked: Unticked, itemId: string): Unticked {
  return { ...unticked, items: withOrWithout(unticked.items, [itemId], !unticked.items.includes(itemId)) };
}

/** What a save takes from the checklist, and which ticked items it saves Unplaced (their Event is unticked). */
export function checklistPicks(checklist: SaveChecklist, unticked: Unticked) {
  const eventIds = checklist.events.map((e) => e.id).filter((id) => !unticked.events.includes(id));
  const all = [...checklist.events.flatMap((e) => e.items), ...checklist.unplaced].filter((i) => !unticked.items.includes(i.id));
  return {
    eventIds,
    itemIds: all.map((i) => i.id),
    savedUnplaced: all.filter((i) => i.eventId && !eventIds.includes(i.eventId)).map((i) => i.id),
  };
}

function bodyFrom(state: State, { date, eventIds, itemIds }: DaySelection): RoutineBody {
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

const isEmpty = (body: RoutineBody) => body.events.length === 0 && body.tasks.length === 0;

export function saveRoutine(state: State, cmd: Extract<Command, { type: 'saveRoutine' }>, now: Now): Changes {
  const name = cmd.name.trim();
  const body = bodyFrom(state, cmd.from);
  if (routineNameProblem(state, name) || isEmpty(body)) return noChanges();
  const row: RoutineRow = { id: cmd.id, name, body: JSON.stringify(body), last_used_at: now, created_at: now, updated_at: now };
  return { ...noChanges(), inserts: [{ table: 'routines', row }] };
}

// -------------------------------------------------------------------------------------------------------------- manage

export function renameRoutine(state: State, cmd: Extract<Command, { type: 'renameRoutine' }>, now: Now): Changes {
  const routine = findRoutine(state, cmd.id);
  const name = cmd.name.trim();
  if (!routine || name === routine.name || routineNameProblem(state, name, routine.id)) return noChanges();
  return { ...noChanges(), updates: [{ table: 'routines', id: routine.id, set: { name, updated_at: now } }] };
}

export function replaceRoutine(state: State, cmd: Extract<Command, { type: 'replaceRoutine' }>, now: Now): Changes {
  const routine = findRoutine(state, cmd.id);
  const body = bodyFrom(state, cmd.from);
  if (!routine || isEmpty(body)) return noChanges();
  return { ...noChanges(), updates: [{ table: 'routines', id: routine.id, set: { body: JSON.stringify(body), updated_at: now } }] };
}

export function deleteRoutine(state: State, cmd: Extract<Command, { type: 'deleteRoutine' }>): Changes {
  if (!findRoutine(state, cmd.id)) return noChanges();
  return { ...noChanges(), deletes: [{ table: 'routines', id: cmd.id }] };
}

// ----------------------------------------------------------------------------------------------------------------- add

/**
 * How the Routine meets the day it is added to.
 * - A Routine Event matches an Event already on the day with the same name and overlapping times. Each Event matches
 *   at most once: the pair with the longest overlap first, then the earliest existing start, then the earliest start
 *   in the Routine.
 * - A Routine Task is already there when its matched Event holds a Task with the same name (done and recurring ones
 *   count), one existing Task for one Routine Task. A Task with Sub-tasks is already there when one Task with that name
 *   holds all of them: placed ones in the matched Events, Unplaced ones anywhere under it; at least one must be placed.
 */
function matchAgainstDay(state: State, routine: RoutineRow, date: DateStr) {
  const body = bodyOf(routine);
  const existing = state.events.filter((e) => !e.deleted_at && e.date === date).sort(byStart);
  const candidates = body.events.flatMap((re) =>
    existing
      .filter((e) => namesMatch(e.title, re.title))
      .map((e) => ({ re, e, shared: overlap(routineEventTimes(re), eventTimes(e)) }))
      .filter((c) => c.shared > 0),
  );
  candidates.sort((a, b) => b.shared - a.shared || a.e.start_time.localeCompare(b.e.start_time) || a.re.start.localeCompare(b.re.start) || a.e.id.localeCompare(b.e.id));
  const matched = new Map<string, EventRow>();
  const used = new Set<string>();
  for (const c of candidates) {
    if (matched.has(c.re.key) || used.has(c.e.id)) continue;
    matched.set(c.re.key, c.e);
    used.add(c.e.id);
  }

  const c = itemContext(state);
  const live = c.live.filter((t) => !t.skipped_at);
  const consumed = new Set<string>();
  const matchedId = (key: string | null) => (key ? matched.get(key)?.id : undefined);
  const alreadyThere = (rt: RoutineTask): TaskRow | undefined => {
    if (!rt.subtasks.length) {
      const eventId = matchedId(rt.event);
      if (!eventId) return undefined;
      return live.find((t) => !consumed.has(t.id) && !t.parent_id && t.event_id === eventId && namesMatch(t.title, rt.title) && !c.subtasksOf(t.id).length);
    }
    if (!rt.subtasks.some((s) => s.event)) return undefined;
    // placed ones first: an Unplaced one matches a Sub-task anywhere, so it must not take one a placed one needs
    const placedFirst = [...rt.subtasks].sort((a, b) => Number(!a.event) - Number(!b.event));
    return live.find((p) => {
      if (consumed.has(p.id) || p.parent_id || !namesMatch(p.title, rt.title)) return false;
      const subs = c.subtasksOf(p.id);
      const took = new Set<string>();
      return placedFirst.every((rs) => {
        const eventId = matchedId(rs.event);
        if (rs.event && !eventId) return false;
        const hit = subs.find((x) => !took.has(x.id) && namesMatch(x.title, rs.title) && (!rs.event || x.event_id === eventId));
        if (hit) took.add(hit.id);
        return !!hit;
      });
    });
  };

  const skipped: { task: RoutineTask; event: EventRow | null }[] = [];
  const added: RoutineTask[] = [];
  for (const rt of body.tasks) {
    const hit = alreadyThere(rt);
    if (!hit) {
      added.push(rt);
      continue;
    }
    consumed.add(hit.id);
    skipped.push({ task: rt, event: rt.subtasks.length ? null : (matched.get(rt.event!) ?? null) });
  }
  const fresh = body.events.filter((re) => !matched.has(re.key));
  return { body, existing, matched, fresh, skipped, added, consumed, nothing: !fresh.length && !added.length };
}

/** What the confirmation shows before a Routine is added to a day. */
export interface AddPlan {
  routineId: string;
  name: string;
  date: DateStr;
  newEvents: number;
  newTasks: number;
  /** Routine Events that will use an Event already on the day, which keeps its own times. */
  reused: { routine: EventTimes; existing: EventTimes }[];
  /** Tasks already there that will not be added; `event` is the reused Event they are in. */
  skipped: { title: string; event: string | null }[];
  /** A new Event overlapping one already on the day. Overlaps never block adding. */
  overlaps: { routine: EventTimes; existing: EventTimes }[];
  /** Added Tasks whose name is already on the day elsewhere (a Sub-task counts by its parent's name). */
  sameName: string[];
  /** Everything in the Routine is already there. */
  nothing: boolean;
}

export function addPlan(state: State, routineId: string, date: DateStr): AddPlan | undefined {
  const routine = findRoutine(state, routineId);
  if (!routine) return undefined;
  const m = matchAgainstDay(state, routine, date);
  const overlaps = m.fresh.flatMap((re) =>
    m.existing.filter((e) => overlap(routineEventTimes(re), eventTimes(e)) > 0).map((e) => ({ routine: routineEventTimes(re), existing: eventTimes(e) })),
  );
  // the Tasks on the day (a Sub-task by its parent), leaving out the ones adding skips
  const { c, items, recurring } = dayContents(state, date);
  const tasksOnDay = [...items, ...recurring]
    .map((t) => (t.parent_id ? c.byId.get(t.parent_id) : t))
    .filter((t): t is TaskRow => !!t && !m.consumed.has(t.id));
  return {
    routineId,
    name: routine.name,
    date,
    newEvents: m.fresh.length,
    newTasks: m.added.length,
    reused: m.body.events.filter((re) => m.matched.has(re.key)).map((re) => ({ routine: routineEventTimes(re), existing: eventTimes(m.matched.get(re.key)!) })),
    skipped: m.skipped.map((s) => ({ title: s.task.title, event: s.event?.title ?? null })),
    overlaps,
    sameName: m.added.filter((rt) => tasksOnDay.some((t) => namesMatch(t.title, rt.title))).map((rt) => rt.title),
    nothing: m.nothing,
  };
}

export function addRoutine(state: State, cmd: Extract<Command, { type: 'addRoutine' }>, now: Now): Changes {
  const routine = findRoutine(state, cmd.id);
  if (!routine) return noChanges();
  const { matched, fresh, added, nothing } = matchAgainstDay(state, routine, cmd.date);
  if (nothing) return noChanges();
  let n = 0;
  const nextId = () => routineCopyId(cmd.copyId, ++n);
  let position = nextPosition(state);
  const changes = noChanges();
  changes.updates.push({ table: 'routines', id: routine.id, set: { last_used_at: now, updated_at: now } });
  const eventIds = new Map<string, string>([...matched].map(([key, e]) => [key, e.id]));
  for (const re of fresh) {
    const { title, start, end } = routineEventTimes(re);
    const row: EventRow = { id: nextId(), title, date: cmd.date, start_time: start, end_time: end, series_id: null, occurrence_date: null, deleted_at: null, created_at: now, updated_at: now };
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
