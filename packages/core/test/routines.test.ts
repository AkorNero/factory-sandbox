import { describe, expect, it } from 'vitest';
import {
  addDays,
  addPlan,
  apply,
  applyChanges,
  checklistPicks,
  dayView,
  noneUnticked,
  routineDetail,
  routineList,
  routineNameProblem,
  saveChecklist,
  toggleChecklistEvent,
  toggleChecklistItem,
  type Command,
  type State,
} from '../src/index.ts';
import { MON_10_15, TODAY, aState, aTask, anEvent } from './helpers.ts';

const run = (state: State, command: Command, now = MON_10_15) => applyChanges(state, apply(state, command, now));

/** A day with Gym 18:00–19:00 holding Stretch, and Call mum in Anytime. */
const gymDay = () =>
  aState({
    events: [anEvent({ id: 'gym', title: 'Gym', start_time: '18:00', end_time: '19:00' })],
    tasks: [aTask({ id: 'stretch', title: 'Stretch', event_id: 'gym' }), aTask({ id: 'mum', title: 'Call mum' })],
  });

describe('saving a day as a Routine', () => {
  it('puts it in the Routines list with how many Events and Tasks it holds', () => {
    const after = run(gymDay(), { type: 'saveRoutine', id: 'r', name: 'Gym day', from: { date: TODAY, eventIds: ['gym'], itemIds: ['stretch', 'mum'] } });

    expect(routineList(after)).toEqual([{ id: 'r', name: 'Gym day', events: 1, tasks: 2 }]);
  });
});

const TUE = addDays(TODAY, 1);
const saved = (state: State, eventIds = ['gym'], itemIds = ['stretch', 'mum']) =>
  run(state, { type: 'saveRoutine', id: 'r', name: 'Gym day', from: { date: TODAY, eventIds, itemIds } });
const add = (state: State, date = TUE, now = MON_10_15) => run(state, { type: 'addRoutine', id: 'r', date, copyId: 'c1' }, now);
/** "Title HH:MM–HH:MM: placed items" for every Event of the day, earliest first. */
const eventsOn = (state: State, date: string) =>
  dayView(state, date, MON_10_15).later.events.map((e) => `${e.title} ${e.start}–${e.end}: ${e.tasks.map((t) => t.title).join(', ')}`);
const notPlaced = (state: State, date: string) => dayView(state, date, MON_10_15).anytime.items.map((t) => t.title);

describe('adding a Routine to a day', () => {
  it("copies its Events at the Routine's times, with their Tasks placed in them, and its Unplaced Tasks onto the day", () => {
    const after = add(saved(gymDay()));

    expect(eventsOn(after, TUE)).toEqual(['Gym 18:00–19:00: Stretch']);
    expect(notPlaced(after, TUE)).toEqual(['Call mum']);
  });
});

/** "Parent › Sub-task" or the Task's title, with " @Event" when placed, for every item on the day (done ones included). */
const itemsOn = (state: State, date: string) => {
  const v = dayView(state, date, MON_10_15);
  // a done item placed in an Event shows in its card and in Done: count it once
  const unique = new Map([...v.later.events.flatMap((e) => e.tasks), ...v.anytime.items, ...v.done.items].map((t) => [t.id, t]));
  return [...unique.values()].map(
    (t) => `${t.parentTitle ? `${t.parentTitle} › ` : ''}${t.title}${t.placement ? ` @${t.placement.title}` : ''}${t.completedTime ? ' (done)' : ''}`,
  );
};

describe('what saving keeps', () => {
  it('keeps Sub-tasks under their parent, each with its own Placement', () => {
    const day = aState({
      events: [anEvent({ id: 'gym', title: 'Gym', start_time: '18:00', end_time: '19:00' })],
      tasks: [
        aTask({ id: 'bag', title: 'Pack bag', position: 1 }),
        aTask({ id: 'shoes', title: 'Shoes', parent_id: 'bag', date: null, event_id: 'gym', position: 2 }),
        aTask({ id: 'towel', title: 'Towel', parent_id: 'bag', date: null, position: 3 }),
      ],
    });

    const after = add(saved(day, ['gym'], ['shoes', 'towel']));

    expect(routineList(after)[0]).toMatchObject({ events: 1, tasks: 1 });
    expect(itemsOn(after, TUE)).toEqual(['Pack bag › Shoes @Gym', 'Pack bag › Towel']);
  });

  it('saves a done item as open, keeping its planned Placement', () => {
    const day = aState({
      events: [anEvent({ id: 'gym', title: 'Gym', start_time: '18:00', end_time: '19:00' })],
      tasks: [aTask({ id: 'stretch', title: 'Stretch', event_id: 'gym', completed_at: '2026-11-16T08:00:00+01:00' })],
    });

    const after = add(saved(day, ['gym'], ['stretch']));

    expect(itemsOn(after, TUE)).toEqual(['Stretch @Gym']);
  });

  it('saves an item Unplaced when its Event is not ticked', () => {
    const after = add(saved(gymDay(), [], ['stretch']));

    expect(itemsOn(after, TUE)).toEqual(['Stretch']);
    expect(eventsOn(after, TUE)).toEqual([]);
  });

  it('saves a recurring Event as a one-off, and never saves a recurring Task or its Sub-tasks', () => {
    const day = aState({
      events: [anEvent({ id: 'standup', title: 'Standup', start_time: '09:30', end_time: '09:45', series_id: 's1', occurrence_date: TODAY })],
      tasks: [
        aTask({ id: 'vit', title: 'Take vitamins', series_id: 's2', occurrence_date: TODAY }),
        aTask({ id: 'water', title: 'Water', series_id: 's3', occurrence_date: TODAY }),
        aTask({ id: 'fern', title: 'Fern', parent_id: 'water', date: null }),
        aTask({ id: 'mum', title: 'Call mum' }),
      ],
    });

    const after = add(saved(day, ['standup'], ['vit', 'fern', 'mum']));

    expect(dayView(after, TUE, MON_10_15).later.events.map((e) => [e.title, e.recurrence])).toEqual([['Standup', null]]);
    expect(itemsOn(after, TUE)).toEqual(['Call mum']);
  });

  it('only saves what belongs to the day: not Someday Tasks, nor items of another day', () => {
    const day = aState({
      tasks: [aTask({ id: 'mum', title: 'Call mum' }), aTask({ id: 'spanish', title: 'Learn Spanish', date: null }), aTask({ id: 'wed', title: 'Wed thing', date: TUE })],
    });

    const after = run(day, { type: 'saveRoutine', id: 'r', name: 'Day', from: { date: TODAY, eventIds: [], itemIds: ['mum', 'spanish', 'wed'] } });

    expect(routineList(after)[0]).toMatchObject({ tasks: 1 });
  });
});

describe('Routine names', () => {
  it('are required', () => {
    expect(routineNameProblem(gymDay(), '   ')).toBe('Give the Routine a name.');
    expect(apply(gymDay(), { type: 'saveRoutine', id: 'r', name: ' ', from: { date: TODAY, eventIds: ['gym'], itemIds: [] } }, MON_10_15).inserts).toEqual([]);
  });

  it('are unique, ignoring case and spaces at either end', () => {
    const state = saved(gymDay());

    expect(routineNameProblem(state, '  gym DAY ')).toBe('You already have a Routine called “gym DAY”.');
    expect(routineNameProblem(state, 'Gym days')).toBeNull();
    expect(apply(state, { type: 'saveRoutine', id: 'r2', name: 'GYM DAY', from: { date: TODAY, eventIds: ['gym'], itemIds: [] } }, MON_10_15).inserts).toEqual([]);
  });

  it('are saved without the spaces at either end', () => {
    const after = run(gymDay(), { type: 'saveRoutine', id: 'r', name: '  Gym day ', from: { date: TODAY, eventIds: ['gym'], itemIds: [] } });

    expect(routineList(after)[0]?.name).toBe('Gym day');
  });
});

describe('saving needs something ticked', () => {
  it('saves nothing when nothing on the day is ticked', () => {
    expect(apply(gymDay(), { type: 'saveRoutine', id: 'r', name: 'Empty', from: { date: TODAY, eventIds: [], itemIds: [] } }, MON_10_15).inserts).toEqual([]);
  });
});

describe('the Routines list', () => {
  const at = (hh: string) => `2026-11-16T${hh}:00:00+01:00`;
  const three = () => {
    let s = gymDay();
    for (const [id, name, time] of [['a', 'Alpha', '08'], ['b', 'Beta', '09'], ['c', 'Gamma', '09']] as const)
      s = run(s, { type: 'saveRoutine', id, name, from: { date: TODAY, eventIds: ['gym'], itemIds: [] } }, at(time));
    return s;
  };
  const names = (s: State) => routineList(s).map((r) => r.name);

  it('is ordered by when each was last used, newest first, ties alphabetical; saving counts as using', () => {
    expect(names(three())).toEqual(['Beta', 'Gamma', 'Alpha']);
  });

  it('moves a Routine to the top when it is added to a day', () => {
    const after = run(three(), { type: 'addRoutine', id: 'a', date: TUE, copyId: 'c1' }, at('10'));

    expect(names(after)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('does not count renaming or replacing as using', () => {
    let after = run(three(), { type: 'renameRoutine', id: 'a', name: 'Aardvark' }, at('10'));
    after = run(after, { type: 'replaceRoutine', id: 'a', from: { date: TODAY, eventIds: [], itemIds: ['mum'] } }, at('11'));

    expect(names(after)).toEqual(['Beta', 'Gamma', 'Aardvark']);
  });

  it('says how many Events and Tasks each holds', () => {
    expect(routineList(saved(gymDay()))).toEqual([{ id: 'r', name: 'Gym day', events: 1, tasks: 2 }]);
  });
});

describe('managing a Routine', () => {
  it('renames it, keeping names unique (its own name in another case is fine)', () => {
    let state = run(saved(gymDay()), { type: 'saveRoutine', id: 'r2', name: 'Rest day', from: { date: TODAY, eventIds: [], itemIds: ['mum'] } });

    expect(apply(state, { type: 'renameRoutine', id: 'r', name: 'rest DAY' }, MON_10_15).updates).toEqual([]);
    state = run(state, { type: 'renameRoutine', id: 'r', name: ' GYM day ' });

    expect(routineList(state).map((r) => r.name)).toContain('GYM day');
    expect(routineNameProblem(state, 'gym day', 'r')).toBeNull();
  });

  it('replaces its contents with what is ticked on the open day, keeping its name', () => {
    const wed = aState({ ...saved(gymDay()), tasks: [...gymDay().tasks, aTask({ id: 'yoga', title: 'Yoga', date: TUE })] });

    const after = add(run(wed, { type: 'replaceRoutine', id: 'r', from: { date: TUE, eventIds: [], itemIds: ['yoga'] } }), addDays(TODAY, 2));

    expect(routineList(after)).toEqual([{ id: 'r', name: 'Gym day', events: 0, tasks: 1 }]);
    expect(itemsOn(after, addDays(TODAY, 2))).toEqual(['Yoga']);
  });

  it('does not replace with nothing ticked', () => {
    expect(apply(saved(gymDay()), { type: 'replaceRoutine', id: 'r', from: { date: TODAY, eventIds: [], itemIds: [] } }, MON_10_15).updates).toEqual([]);
  });

  it('deletes it', () => {
    expect(routineList(run(saved(gymDay()), { type: 'deleteRoutine', id: 'r' }))).toEqual([]);
  });

  it('never changes the days it was already added to, by editing or by deleting it', () => {
    const added = add(saved(gymDay()));
    const before = itemsOn(added, TUE);

    let after = run(added, { type: 'renameRoutine', id: 'r', name: 'Other' });
    after = run(after, { type: 'replaceRoutine', id: 'r', from: { date: TODAY, eventIds: [], itemIds: ['mum'] } });
    after = run(after, { type: 'deleteRoutine', id: 'r' });

    expect(itemsOn(after, TUE)).toEqual(before);
    expect(eventsOn(after, TUE)).toEqual(['Gym 18:00–19:00: Stretch']);
  });
});

/** `state` with these Events and Tasks added on Tuesday. */
const onTuesday = (state: State, events: Parameters<typeof anEvent>[0][], tasks: Parameters<typeof aTask>[0][] = []) =>
  aState({ ...state, events: [...state.events, ...events.map((e) => anEvent({ date: TUE, ...e }))], tasks: [...state.tasks, ...tasks.map((t) => aTask({ date: TUE, ...t }))] });
/** The saved "Gym day" Routine, and Tuesday already holding these Events (and Tasks). */
const tuesdayWith = (events: Parameters<typeof anEvent>[0][], tasks: Parameters<typeof aTask>[0][] = []) => onTuesday(saved(gymDay()), events, tasks);

describe('adding reuses a matching Event already on the day', () => {
  it('uses an Event with the same name (ignoring case and end spaces) and overlapping times; it keeps its own times', () => {
    const after = add(tuesdayWith([{ id: 'g2', title: ' gym', start_time: '18:15', end_time: '19:15' }]));

    expect(eventsOn(after, TUE)).toEqual([' gym 18:15–19:15: Stretch']);
  });

  it('makes a new Event when the times only touch, or the name differs', () => {
    const after = add(tuesdayWith([
      { id: 'g2', title: 'Gym', start_time: '19:00', end_time: '20:00' },
      { id: 'g3', title: 'Gym class', start_time: '18:00', end_time: '19:00' },
    ]));

    expect(eventsOn(after, TUE)).toEqual(['Gym 18:00–19:00: Stretch', 'Gym class 18:00–19:00: ', 'Gym 19:00–20:00: ']);
  });

  it('can reuse a recurring Event', () => {
    const after = add(tuesdayWith([{ id: 'g2', title: 'Gym', start_time: '18:00', end_time: '19:00', series_id: 's1', occurrence_date: TUE }]));

    expect(after.events.filter((e) => e.date === TUE)).toHaveLength(1);
    expect(after.tasks.find((t) => t.date === TUE && t.title === 'Stretch')?.event_id).toBe('g2');
  });

  it('pairs by the longest overlap, and uses each Event at most once', () => {
    const day = aState({
      events: [
        anEvent({ id: 'w1', title: 'Work', start_time: '09:00', end_time: '10:00' }),
        anEvent({ id: 'w2', title: 'Work', start_time: '10:00', end_time: '12:00' }),
      ],
      tasks: [aTask({ id: 'a', title: 'A', event_id: 'w1' }), aTask({ id: 'b', title: 'B', event_id: 'w2' })],
    });
    let state = run(day, { type: 'saveRoutine', id: 'r', name: 'Work day', from: { date: TODAY, eventIds: ['w1', 'w2'], itemIds: ['a', 'b'] } });
    // Tuesday's one Work Event overlaps the Routine's 09–10 by 30 minutes and its 10–12 by 90
    state = aState({ ...state, events: [...state.events, anEvent({ id: 'tw', title: 'Work', date: TUE, start_time: '09:30', end_time: '11:30' })] });

    const after = add(state);

    expect(eventsOn(after, TUE)).toEqual(['Work 09:00–10:00: A', 'Work 09:30–11:30: B']);
  });

  it('breaks a tie by the earliest existing Event, then the earliest Routine Event', () => {
    const day = aState({
      events: [anEvent({ id: 'w1', title: 'Work', start_time: '09:00', end_time: '11:00' })],
      tasks: [aTask({ id: 'a', title: 'A', event_id: 'w1' })],
    });
    let state = run(day, { type: 'saveRoutine', id: 'r', name: 'Work day', from: { date: TODAY, eventIds: ['w1'], itemIds: ['a'] } });
    // both overlap 09–11 by an hour
    state = aState({
      ...state,
      events: [
        ...state.events,
        anEvent({ id: 'late', title: 'Work', date: TUE, start_time: '10:00', end_time: '12:00' }),
        anEvent({ id: 'early', title: 'Work', date: TUE, start_time: '08:00', end_time: '10:00' }),
      ],
    });

    const after = add(state);

    expect(after.tasks.find((t) => t.date === TUE && t.title === 'A')?.event_id).toBe('early');
  });
});

const tuesdayGym = { id: 'g2', title: 'Gym', start_time: '18:15', end_time: '19:15' };
const tuesdayItems = (state: State) => itemsOn(state, TUE).sort();

describe('adding skips Tasks already in a reused Event', () => {
  it('skips a Task when the reused Event already holds one with the same name, done ones included', () => {
    const after = add(tuesdayWith([tuesdayGym], [{ id: 's2', title: 'STRETCH', event_id: 'g2', completed_at: '2026-11-17T08:00:00+01:00' }]));

    expect(tuesdayItems(after)).toEqual(['Call mum', 'STRETCH @Gym (done)']);
  });

  it('counts a recurring Task already there', () => {
    const after = add(tuesdayWith([tuesdayGym], [{ id: 's2', title: 'Stretch', event_id: 'g2', series_id: 's9', occurrence_date: TUE }]));

    expect(tuesdayItems(after)).toEqual(['Call mum', 'Stretch @Gym']);
  });

  it('matches one for one: one Task already there skips only one copy', () => {
    const day = aState({
      events: [anEvent({ id: 'gym', title: 'Gym', start_time: '18:00', end_time: '19:00' })],
      tasks: [aTask({ id: 'x1', title: 'Set', event_id: 'gym', position: 1 }), aTask({ id: 'x2', title: 'Set', event_id: 'gym', position: 2 })],
    });
    let state = run(day, { type: 'saveRoutine', id: 'r', name: 'Sets', from: { date: TODAY, eventIds: ['gym'], itemIds: ['x1', 'x2'] } });
    state = aState({ ...state, events: [...state.events, anEvent({ ...tuesdayGym, date: TUE })], tasks: [...state.tasks, aTask({ id: 'have', title: 'Set', date: TUE, event_id: 'g2' })] });

    expect(tuesdayItems(add(state))).toEqual(['Set @Gym', 'Set @Gym']);
  });

  it('never skips a Task the Routine keeps Unplaced, nor one in an Event that was not reused', () => {
    const after = add(tuesdayWith([], [{ id: 'm2', title: 'Call mum' }]));

    expect(tuesdayItems(after)).toEqual(['Call mum', 'Call mum', 'Stretch @Gym']);
  });
});

describe('adding a Task with Sub-tasks', () => {
  /** "Pack bag" with Shoes placed in Gym and Towel Unplaced, saved as a Routine. */
  const packBag = () => {
    const day = aState({
      events: [anEvent({ id: 'gym', title: 'Gym', start_time: '18:00', end_time: '19:00' })],
      tasks: [
        aTask({ id: 'bag', title: 'Pack bag', position: 1 }),
        aTask({ id: 'shoes', title: 'Shoes', parent_id: 'bag', date: null, event_id: 'gym', position: 2 }),
        aTask({ id: 'towel', title: 'Towel', parent_id: 'bag', date: null, position: 3 }),
      ],
    });
    return run(day, { type: 'saveRoutine', id: 'r', name: 'Gym day', from: { date: TODAY, eventIds: ['gym'], itemIds: ['shoes', 'towel'] } });
  };
  const withTuesday = (state: State, tasks: Parameters<typeof aTask>[0][]) => onTuesday(state, [tuesdayGym], tasks);

  it('skips it when one Task with that name holds all its Sub-tasks: placed ones in the reused Event, Unplaced ones anywhere under it', () => {
    const state = withTuesday(packBag(), [
      { id: 'b2', title: 'Pack bag' },
      { id: 's2', title: 'Shoes', parent_id: 'b2', date: null, event_id: 'g2' },
      { id: 't2', title: 'Towel', parent_id: 'b2', date: null, event_id: 'g2' },
    ]);

    expect(tuesdayItems(add(state))).toEqual(['Pack bag › Shoes @Gym', 'Pack bag › Towel @Gym']);
  });

  it('adds a full new copy when a placed Sub-task is missing or elsewhere', () => {
    const state = withTuesday(packBag(), [
      { id: 'b2', title: 'Pack bag' },
      { id: 's2', title: 'Shoes', parent_id: 'b2', date: null },
      { id: 't2', title: 'Towel', parent_id: 'b2', date: null },
    ]);

    expect(tuesdayItems(add(state))).toEqual(['Pack bag › Shoes', 'Pack bag › Shoes @Gym', 'Pack bag › Towel', 'Pack bag › Towel']);
  });

  it('matches placed Sub-tasks first, so an Unplaced one never takes the Sub-task a placed one needs', () => {
    let state = aState({
      events: [anEvent({ id: 'gym', title: 'Gym', start_time: '18:00', end_time: '19:00' })],
      tasks: [
        aTask({ id: 'bag', title: 'Pack bag', position: 1 }),
        aTask({ id: 'loose', title: 'Shoes', parent_id: 'bag', date: null, position: 2 }),
        aTask({ id: 'placed', title: 'Shoes', parent_id: 'bag', date: null, event_id: 'gym', position: 3 }),
      ],
    });
    state = run(state, { type: 'saveRoutine', id: 'r', name: 'Gym day', from: { date: TODAY, eventIds: ['gym'], itemIds: ['loose', 'placed'] } });
    // Tuesday's Pack bag holds both: the one in Gym comes first, so a greedy match would give it to the Unplaced Shoes
    state = withTuesday(state, [
      { id: 'b2', title: 'Pack bag' },
      { id: 'x1', title: 'Shoes', parent_id: 'b2', date: null, event_id: 'g2', position: 10 },
      { id: 'x2', title: 'Shoes', parent_id: 'b2', date: null, position: 11 },
    ]);

    expect(tuesdayItems(add(state))).toEqual(['Pack bag › Shoes', 'Pack bag › Shoes @Gym']);
  });

  it('always adds it when none of its Sub-tasks is placed', () => {
    let state = aState({
      tasks: [aTask({ id: 'bag', title: 'Pack bag' }), aTask({ id: 'towel', title: 'Towel', parent_id: 'bag', date: null })],
    });
    state = run(state, { type: 'saveRoutine', id: 'r', name: 'Bag', from: { date: TODAY, eventIds: [], itemIds: ['towel'] } });
    state = aState({ ...state, tasks: [...state.tasks, aTask({ id: 'b2', title: 'Pack bag', date: TUE }), aTask({ id: 't2', title: 'Towel', parent_id: 'b2', date: null })] });

    expect(tuesdayItems(add(state))).toEqual(['Pack bag › Towel', 'Pack bag › Towel']);
  });
});

describe('the confirmation before adding', () => {
  it('lists the Events it will use, the items already there, and how many Events and Tasks are new', () => {
    const state = tuesdayWith([tuesdayGym], [{ id: 's2', title: 'Stretch', event_id: 'g2' }]);

    expect(addPlan(state, 'r', TUE)).toMatchObject({
      name: 'Gym day',
      newEvents: 0,
      newTasks: 1,
      reused: [{ routine: { title: 'Gym', start: '18:00', end: '19:00' }, existing: { title: 'Gym', start: '18:15', end: '19:15' } }],
      skipped: [{ title: 'Stretch', event: 'Gym' }],
      overlaps: [],
      sameName: [],
      nothing: false,
    });
  });

  it('flags new Events overlapping one already on the day, but not back-to-back ones or overlaps inside the Routine', () => {
    let state = aState({
      events: [
        anEvent({ id: 'a', title: 'Walk', start_time: '19:00', end_time: '20:00' }),
        anEvent({ id: 'b', title: 'Dinner', start_time: '19:30', end_time: '20:30' }),
      ],
    });
    state = run(state, { type: 'saveRoutine', id: 'r', name: 'Evening', from: { date: TODAY, eventIds: ['a', 'b'], itemIds: [] } });
    state = aState({
      ...state,
      events: [
        ...state.events,
        anEvent({ id: 'movie', title: 'Movie', date: TUE, start_time: '20:00', end_time: '22:00' }),
        anEvent({ id: 'call', title: 'Call', date: TUE, start_time: '18:00', end_time: '19:00' }),
      ],
    });

    expect(addPlan(state, 'r', TUE)?.overlaps).toEqual([
      { routine: { title: 'Dinner', start: '19:30', end: '20:30' }, existing: { title: 'Movie', start: '20:00', end: '22:00' } },
    ]);
  });

  it('lists added Tasks whose name is already on the day, comparing a Sub-task by its parent', () => {
    const state = tuesdayWith([], [{ id: 'm2', title: 'call MUM' }, { id: 'p', title: 'Stretch' }, { id: 'sub', title: 'Other', parent_id: 'p', date: null }]);

    expect(addPlan(state, 'r', TUE)?.sameName).toEqual(['Stretch', 'Call mum']);
  });

  it('does not count a Task that was skipped as a same name', () => {
    const state = tuesdayWith([tuesdayGym], [{ id: 's2', title: 'Stretch', event_id: 'g2' }]);

    expect(addPlan(state, 'r', TUE)?.sameName).toEqual([]);
  });

  it('says when nothing would be added, and adding then changes nothing (not even when it was last used)', () => {
    const state = tuesdayWith([tuesdayGym], [{ id: 's2', title: 'Stretch', event_id: 'g2' }, { id: 'm2', title: 'Call mum' }]);
    const onlyStretch = run(state, { type: 'replaceRoutine', id: 'r', from: { date: TODAY, eventIds: ['gym'], itemIds: ['stretch'] } });

    expect(addPlan(onlyStretch, 'r', TUE)?.nothing).toBe(true);
    expect(apply(onlyStretch, { type: 'addRoutine', id: 'r', date: TUE, copyId: 'c' }, MON_10_15)).toEqual({ inserts: [], updates: [], deletes: [] });
  });

  it('adds everything, even items whose time has already passed today', () => {
    // the Routine is kept, the day it came from is cleared
    const emptyMonday = aState({ routines: saved(gymDay()).routines });

    const after = add(emptyMonday, TODAY, '2026-11-16T21:00:00+01:00');

    expect(after.events.map((e) => `${e.title} ${e.date} ${e.start_time}`)).toEqual([`Gym ${TODAY} 18:00`]);
    expect(after.tasks.map((t) => t.title)).toEqual(['Stretch', 'Call mum']);
  });
});

describe('the save checklist', () => {
  it("offers the open day's Events with their items, then the Unplaced items, naming Sub-tasks \"Parent › Sub-task\"", () => {
    const day = aState({
      events: [
        anEvent({ id: 'gym', title: 'Gym', start_time: '18:00', end_time: '19:00' }),
        anEvent({ id: 'dw', title: 'Deep work', start_time: '10:00', end_time: '12:00', series_id: 's1', occurrence_date: TODAY }),
      ],
      tasks: [
        aTask({ id: 'stretch', title: 'Stretch', event_id: 'gym', completed_at: '2026-11-16T08:00:00+01:00', position: 1 }),
        aTask({ id: 'bag', title: 'Pack bag', position: 2 }),
        aTask({ id: 'shoes', title: 'Shoes', parent_id: 'bag', date: null, position: 3 }),
        aTask({ id: 'vit', title: 'Take vitamins', series_id: 's2', occurrence_date: TODAY, position: 4 }),
        aTask({ id: 'spanish', title: 'Learn Spanish', date: null, position: 5 }),
      ],
    });

    expect(saveChecklist(day, TODAY)).toEqual({
      events: [
        { id: 'dw', title: 'Deep work', start: '10:00', end: '12:00', recurring: true, items: [] },
        { id: 'gym', title: 'Gym', start: '18:00', end: '19:00', recurring: false, items: [{ id: 'stretch', label: 'Stretch', eventId: 'gym', done: true }] },
      ],
      unplaced: [{ id: 'shoes', label: 'Pack bag › Shoes', eventId: null, done: false }],
      recurring: ['Take vitamins'],
      empty: false,
    });
  });

  it('is empty on a day with nothing to save', () => {
    expect(saveChecklist(aState({ tasks: [aTask({ id: 'x', title: 'Someday', date: null })] }), TODAY).empty).toBe(true);
  });
});

describe('ticking the save checklist', () => {
  const checklist = () => saveChecklist(gymDay(), TODAY);

  it('starts with everything ticked', () => {
    expect(checklistPicks(checklist(), noneUnticked())).toEqual({ eventIds: ['gym'], itemIds: ['stretch', 'mum'], savedUnplaced: [] });
  });

  it('unticks an Event together with its items, and ticks them all again with it', () => {
    const off = toggleChecklistEvent(checklist(), noneUnticked(), 'gym');
    expect(checklistPicks(checklist(), off)).toEqual({ eventIds: [], itemIds: ['mum'], savedUnplaced: [] });

    const back = toggleChecklistEvent(checklist(), toggleChecklistItem(off, 'mum'), 'gym');
    expect(checklistPicks(checklist(), back)).toEqual({ eventIds: ['gym'], itemIds: ['stretch'], savedUnplaced: [] });
  });

  it('says which ticked items will be saved Unplaced: those whose Event is unticked', () => {
    const off = toggleChecklistItem(toggleChecklistEvent(checklist(), noneUnticked(), 'gym'), 'stretch');

    expect(checklistPicks(checklist(), off)).toEqual({ eventIds: [], itemIds: ['stretch', 'mum'], savedUnplaced: ['stretch'] });
  });
});

describe('a Routine opened from the list', () => {
  it('shows each Event with what is placed in it, then what is not placed', () => {
    const day = aState({
      events: [anEvent({ id: 'gym', title: 'Gym', start_time: '18:00', end_time: '19:00' })],
      tasks: [
        aTask({ id: 'stretch', title: 'Stretch', event_id: 'gym', position: 1 }),
        aTask({ id: 'bag', title: 'Pack bag', position: 2 }),
        aTask({ id: 'shoes', title: 'Shoes', parent_id: 'bag', date: null, event_id: 'gym', position: 3 }),
        aTask({ id: 'towel', title: 'Towel', parent_id: 'bag', date: null, position: 4 }),
      ],
    });
    const state = run(day, { type: 'saveRoutine', id: 'r', name: 'Gym day', from: { date: TODAY, eventIds: ['gym'], itemIds: ['stretch', 'shoes', 'towel'] } });

    expect(routineDetail(state, 'r')).toEqual({
      id: 'r',
      name: 'Gym day',
      events: 1,
      tasks: 2,
      groups: [
        { event: { title: 'Gym', start: '18:00', end: '19:00' }, items: ['Stretch', 'Pack bag › Shoes'] },
        { event: null, items: ['Pack bag › Towel'] },
      ],
    });
  });
});
