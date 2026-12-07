import {
  addPlan,
  routineDetail,
  routineList,
  routineNameProblem,
  saveChecklist,
  type AddPlan,
  type Command,
  type SaveChecklist,
  type Slot,
  type State,
} from '@dayplanner/core';
import { useState, type FormEvent, type ReactNode } from 'react';

/**
 * The Routines sheet (design R1): a bottom sheet that moves through steps, with ‹ Back between them:
 * the list, then one Routine, then the save checklist or the add confirmation. The rules all live in the core.
 */

type Step =
  | { kind: 'list' }
  | { kind: 'routine'; id: string }
  | { kind: 'save' }
  | { kind: 'replace'; id: string }
  | { kind: 'confirm'; id: string };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const range = (s: Slot) => `${s.start}–${s.end}`;
const summary = (r: { events: number; tasks: number }) => `${plural(r.events, 'Event')} · ${plural(r.tasks, 'Task')}`;

export function RoutinesSheet({
  state,
  date,
  dayName,
  run,
  onClose,
  onToast,
}: {
  state: State;
  /** The open day: Routines are saved from it and added to it. */
  date: string;
  /** "Thu 3 Dec" */
  dayName: string;
  run: (c: Command) => Promise<unknown>;
  onClose: () => void;
  onToast: (text: string) => void;
}) {
  const [step, setStep] = useState<Step>({ kind: 'list' });
  const toList = () => setStep({ kind: 'list' });

  let title: string;
  let back: (() => void) | null = null;
  let body: ReactNode;
  switch (step.kind) {
    case 'list':
      title = 'Routines';
      body = <List state={state} dayName={dayName} onOpen={(id) => setStep({ kind: 'routine', id })} onAdd={(id) => setStep({ kind: 'confirm', id })} onSave={() => setStep({ kind: 'save' })} />;
      break;
    case 'routine': {
      const detail = routineDetail(state, step.id);
      if (!detail) return null;
      title = detail.name;
      back = toList;
      body = (
        <RoutineView
          key={detail.id}
          state={state}
          detail={detail}
          dayName={dayName}
          run={run}
          onAdd={() => setStep({ kind: 'confirm', id: detail.id })}
          onReplace={() => setStep({ kind: 'replace', id: detail.id })}
          onDeleted={() => {
            onToast(`Deleted “${detail.name}”`);
            toList();
          }}
        />
      );
      break;
    }
    case 'save':
    case 'replace': {
      const replacing = step.kind === 'replace' ? state.routines.find((r) => r.id === step.id) : undefined;
      if (step.kind === 'replace' && !replacing) return null;
      title = replacing ? `Replace “${replacing.name}” with ${dayName}` : `Save ${dayName} as a Routine`;
      back = replacing ? () => setStep({ kind: 'routine', id: replacing.id }) : toList;
      body = (
        <SaveForm
          state={state}
          checklist={saveChecklist(state, date)}
          replacing={replacing ? { id: replacing.id, name: replacing.name } : null}
          onCancel={back}
          onSave={async (name, eventIds, itemIds) => {
            if (replacing) {
              await run({ type: 'replaceRoutine', id: replacing.id, date, eventIds, itemIds });
              onToast(`Replaced the contents of “${replacing.name}”`);
              setStep({ kind: 'routine', id: replacing.id });
            } else {
              await run({ type: 'saveRoutine', id: crypto.randomUUID(), name, date, eventIds, itemIds });
              onToast(`Saved “${name.trim()}”`);
              toList();
            }
          }}
        />
      );
      break;
    }
    case 'confirm': {
      const plan = addPlan(state, step.id, date);
      if (!plan) return null;
      title = plan.nothing ? 'Nothing to add' : 'Add Routine';
      back = toList;
      body = (
        <Confirm
          plan={plan}
          dayName={dayName}
          onCancel={toList}
          onClose={onClose}
          onAdd={async () => {
            await run({ type: 'addRoutine', id: plan.routineId, date, copyId: crypto.randomUUID() });
            onClose();
            onToast(`Added “${plan.name}” to ${dayName}`);
          }}
        />
      );
      break;
    }
  }

  return (
    <div className="backdrop" onClick={onClose}>
      <div className="sheet routines" role="dialog" aria-label="Routines" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div className="sheet-top">
          {back && (
            <button type="button" className="back" onClick={back}>
              ‹ Back
            </button>
          )}
          <h2>{title}</h2>
          <button type="button" className="close" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        {body}
      </div>
    </div>
  );
}

function List({
  state,
  dayName,
  onOpen,
  onAdd,
  onSave,
}: {
  state: State;
  dayName: string;
  onOpen: (id: string) => void;
  onAdd: (id: string) => void;
  onSave: () => void;
}) {
  const routines = routineList(state);
  return (
    <>
      {routines.length === 0 ? (
        <p className="mute">No Routines yet</p>
      ) : (
        <ul className="routine-list">
          {routines.map((r) => (
            <li key={r.id}>
              <button type="button" className="routine-name" onClick={() => onOpen(r.id)}>
                <b>{r.name}</b>
                <span className="mute">{summary(r)}</span>
              </button>
              <button type="button" className="small" onClick={() => onAdd(r.id)}>
                Add to {dayName}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="actions">
        <button type="button" onClick={onSave}>
          Save {dayName} as a Routine
        </button>
      </div>
    </>
  );
}

function RoutineView({
  state,
  detail,
  dayName,
  run,
  onAdd,
  onReplace,
  onDeleted,
}: {
  state: State;
  detail: NonNullable<ReturnType<typeof routineDetail>>;
  dayName: string;
  run: (c: Command) => Promise<unknown>;
  onAdd: () => void;
  onReplace: () => void;
  onDeleted: () => void;
}) {
  const [mode, setMode] = useState<'idle' | 'rename' | 'delete'>('idle');
  const [name, setName] = useState(detail.name);
  const [error, setError] = useState<string | null>(null);
  const rename = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() === detail.name) return setMode('idle');
    const problem = routineNameProblem(state, name, detail.id);
    if (problem) return setError(problem);
    await run({ type: 'renameRoutine', id: detail.id, name });
    setMode('idle');
    setError(null);
  };
  return (
    <>
      <p className="mute">{summary(detail)}</p>
      <div className="routine-tree">
        {detail.groups.map((g, i) => (
          <div key={i}>
            <p className={g.event ? 'tree-event' : 'tree-group'}>
              {g.event ? (
                <>
                  {g.event.title} <span className="mute">{range(g.event)}</span>
                </>
              ) : (
                'Not placed'
              )}
            </p>
            {g.items.map((item, k) => (
              <p key={k} className="tree-item">
                {item}
              </p>
            ))}
          </div>
        ))}
      </div>
      {mode === 'rename' && (
        <form className="inline-form" onSubmit={rename}>
          <input aria-label="Routine name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          {error && <p className="error">{error}</p>}
          <div className="actions">
            <button type="submit" className="primary">Rename</button>
            <button type="button" onClick={() => { setMode('idle'); setError(null); setName(detail.name); }}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {mode === 'delete' && (
        <div className="confirm-box" role="alertdialog" aria-label="Delete Routine">
          <p>Delete “{detail.name}”? Days you've added it to won't change.</p>
          <div className="actions">
            <button
              type="button"
              className="danger"
              onClick={async () => {
                await run({ type: 'deleteRoutine', id: detail.id });
                onDeleted();
              }}
            >
              Delete
            </button>
            <button type="button" onClick={() => setMode('idle')}>Cancel</button>
          </div>
        </div>
      )}
      {mode === 'idle' && (
        <div className="actions">
          <button type="button" className="primary" onClick={onAdd}>
            Add to {dayName}
          </button>
          <button type="button" onClick={() => setMode('rename')}>Rename</button>
          <button type="button" onClick={onReplace}>Replace with {dayName}</button>
          <button type="button" className="danger" onClick={() => setMode('delete')}>Delete</button>
        </div>
      )}
    </>
  );
}

/** The checklist starts with everything ticked. Unticking an Event unticks its items; ticking it again ticks them all. */
function SaveForm({
  state,
  checklist,
  replacing,
  onCancel,
  onSave,
}: {
  state: State;
  checklist: SaveChecklist;
  replacing: { id: string; name: string } | null;
  onCancel: () => void;
  onSave: (name: string, eventIds: string[], itemIds: string[]) => Promise<void>;
}) {
  const allItems = [...checklist.events.flatMap((e) => e.items), ...checklist.unplaced];
  // what is unticked: everything else is ticked, including anything that reaches the day while the sheet is open
  const [offEvents, setOffEvents] = useState<Set<string>>(() => new Set());
  const [offItems, setOffItems] = useState<Set<string>>(() => new Set());
  const events = new Set(checklist.events.map((e) => e.id).filter((id) => !offEvents.has(id)));
  const items = new Set(allItems.map((i) => i.id).filter((id) => !offItems.has(id)));
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (checklist.empty) return <p className="mute">Nothing to save on this day.</p>;

  const toggleEvent = (id: string) => {
    const its = checklist.events.find((e) => e.id === id)?.items.map((i) => i.id) ?? [];
    const off = events.has(id);
    setOffEvents((s) => withOrWithout(s, [id], off));
    setOffItems((s) => withOrWithout(s, its, off));
  };
  const toggleItem = (id: string) => setOffItems((s) => withOrWithout(s, [id], !s.has(id)));
  const eventCount = checklist.events.filter((e) => events.has(e.id)).length;
  const itemCount = allItems.filter((i) => items.has(i.id)).length;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!replacing) {
      const problem = routineNameProblem(state, name);
      if (problem) return setError(problem);
    }
    await onSave(name, [...events], [...items]);
  };

  const itemRow = (i: (typeof allItems)[number]) => (
    <label key={i.id} className="check item">
      <input type="checkbox" checked={items.has(i.id)} onChange={() => toggleItem(i.id)} />
      <span>
        {i.label}
        {i.done && <span className="mute"> done, saved unticked</span>}
        {items.has(i.id) && i.eventId && !events.has(i.eventId) && <span className="badge warn">saved Unplaced</span>}
      </span>
    </label>
  );

  return (
    <form className="save-form" onSubmit={submit}>
      {!replacing && <input aria-label="Routine name" placeholder="Routine name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />}
      {error && <p className="error">{error}</p>}
      <div className="checklist">
        {checklist.events.map((e) => (
          <div key={e.id}>
            <label className="check event">
              <input type="checkbox" checked={events.has(e.id)} onChange={() => toggleEvent(e.id)} />
              <span>
                {e.title} <span className="mute">{range(e)}</span>
                {e.recurring && <span className="badge">↻ saved as a one-off</span>}
              </span>
            </label>
            {e.items.map(itemRow)}
          </div>
        ))}
        {checklist.unplaced.length > 0 && (
          <>
            <p className="tree-group">Not placed</p>
            {checklist.unplaced.map(itemRow)}
          </>
        )}
      </div>
      {checklist.recurring.length > 0 && <p className="note">Recurring Tasks aren't saved: {checklist.recurring.join(', ')}</p>}
      <div className="actions">
        <button type="submit" className="primary" disabled={eventCount + itemCount === 0}>
          {replacing ? `Replace contents of “${replacing.name}”` : 'Save'}
        </button>
        <button type="button" onClick={onCancel}>Cancel</button>
        <span className="mute">
          {plural(eventCount, 'Event')} · {plural(itemCount, 'item')} ticked
        </span>
      </div>
    </form>
  );
}

const withOrWithout = (set: Set<string>, ids: string[], on: boolean) => {
  const next = new Set(set);
  for (const id of ids) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
};

function Confirm({
  plan,
  dayName,
  onAdd,
  onCancel,
  onClose,
}: {
  plan: AddPlan;
  dayName: string;
  onAdd: () => Promise<void>;
  onCancel: () => void;
  onClose: () => void;
}) {
  if (plan.nothing)
    return (
      <>
        <p>
          Everything in “{plan.name}” is already on {dayName}.
        </p>
        <div className="actions">
          <button type="button" onClick={onClose}>Close</button>
        </div>
      </>
    );
  const section = (heading: string, lines: string[], warn = false) =>
    lines.length > 0 && (
      <section className={`confirm-list ${warn ? 'warn' : ''}`} aria-label={heading}>
        <h3>{heading}</h3>
        <ul>
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      </section>
    );
  return (
    <>
      <p className="confirm-head">
        <b>
          Add “{plan.name}” to {dayName}?
        </b>{' '}
        <span className="mute">
          +{plural(plan.newEvents, 'Event')} · +{plural(plan.newTasks, 'Task')}
        </span>
      </p>
      {section(
        'Uses Events already there',
        plan.reused.map((r) => `${r.routine.title} ${range(r.routine)} → uses ${r.existing.title} ${range(r.existing)}, which keeps its times`),
      )}
      {section(
        'Already there, not added',
        plan.skipped.map((s) => (s.event ? `${s.title} (in ${s.event})` : s.title)),
      )}
      {section(
        '⚠ Overlaps',
        plan.overlaps.map((o) => `${o.routine.title} ${range(o.routine)} overlaps ${o.existing.title} ${range(o.existing)}`),
        true,
      )}
      {section('Same name already on this day', plan.sameName, true)}
      <div className="actions">
        <button type="button" className="primary" onClick={onAdd}>
          Add
        </button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </>
  );
}
