"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import DatePicker from "@/components/DatePicker";
import { plainText } from "@/components/LinkedText";
import { isContractorArchived } from "@/components/ContractorsView";
import { ARCHIVED_SECTION, sectionsInOrder } from "@/components/Sidebar";
import { useClosures, formatClosureRange } from "@/lib/closures";
import {
  addQuarterlyGoal,
  deleteQuarterlyGoal,
  fetchQuarterActivity,
  fetchQuarterlyGoals,
  updateQuarterlyGoal,
} from "@/lib/data";
import {
  daysBetween,
  inRange,
  money,
  mondaysIn,
  monthsOf,
  quarterKey,
  quarterLabel,
  quarterOf,
  quarterRange,
  sameQuarter,
  shiftQuarter,
  shortDate,
  toIso,
  torontoDate,
  type Quarter,
} from "@/lib/quarters";
import type {
  Contractor,
  Milestone,
  MilestoneKind,
  Project,
  QuarterActivity,
  QuarterlyGoal,
  StudioClosure,
} from "@/lib/types";

type Range = { startIso: string; endIso: string };

const CLOSED_LOST = ["closed_lost", "ghost"];

function amountOf(m: Milestone) {
  const n = m.amount === null || m.amount === undefined || m.amount === "" ? NaN : Number(m.amount);
  return Number.isFinite(n) ? n : null;
}

// Position of a date inside the quarter as a percentage, clamped to the edges.
function pct(iso: string, range: Range) {
  const total = daysBetween(range.startIso, range.endIso) + 1;
  const at = Math.min(Math.max(daysBetween(range.startIso, iso), 0), total);
  return (at / total) * 100;
}

function spanStyle(startIso: string, endIso: string, range: Range) {
  const left = pct(startIso, range);
  // End is inclusive, so the bar reaches the end of that day.
  const total = daysBetween(range.startIso, range.endIso) + 1;
  const endAt = Math.min(Math.max(daysBetween(range.startIso, endIso) + 1, 0), total);
  const right = (endAt / total) * 100;
  return { left: `${left}%`, width: `${Math.max(right - left, 0.6)}%` };
}

/* ------------------------------------------------------------------ */
/* Timeline                                                            */
/* ------------------------------------------------------------------ */

type Marker = {
  id: string;
  date: string;
  kind: MilestoneKind | "end";
  done: boolean;
  late: boolean;
  title: string;
  // What the hover card shows.
  card: {
    heading: string;
    owner: string;
    status: string | null;
    amount: number | null;
  };
  // Present for client milestones and invoices, which can be edited from the card.
  milestone?: { projectId: string; section: string; id: string; completed: boolean };
};

type MarkerActions = {
  onChangeDate: (projectId: string, milestoneId: string, date: string) => void;
  onToggleDone: (projectId: string, milestoneId: string, completed: boolean) => void;
  onOpenClient: (section: string, projectId: string) => void;
};

const KIND_LABEL: Record<Marker["kind"], string> = {
  milestone: "Milestone",
  invoice: "Invoice",
  end: "Contract ends",
};

// Hover card for a timeline marker. Hovering shows it; clicking pins it open
// so the date can be changed or the milestone ticked off.
function MarkerCard({
  marker,
  anchor,
  pinned,
  actions,
  onClose,
  onKeepOpen,
  onLeave,
}: {
  marker: Marker;
  anchor: DOMRect;
  pinned: boolean;
  actions?: MarkerActions;
  onClose: () => void;
  onKeepOpen: () => void;
  onLeave: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: anchor.bottom + 8, left: anchor.left - 20 });

  // Sit below the marker, flip above if there's no room, stay on screen.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const margin = 8;
    let top = anchor.bottom + 8;
    if (top + height > window.innerHeight - margin) top = Math.max(margin, anchor.top - 8 - height);
    const left = Math.min(
      Math.max(margin, anchor.left + anchor.width / 2 - width / 2),
      window.innerWidth - margin - width
    );
    setPos({ top, left });
  }, [anchor, pinned]);

  useEffect(() => {
    if (!pinned) return;
    function onDown(e: MouseEvent) {
      const t = e.target as HTMLElement;
      if (ref.current?.contains(t) || t.closest(".date-picker-popover") || t.closest(".qt-marker")) return;
      onClose();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [pinned, onClose]);

  const m = marker.milestone;
  return (
    <div
      ref={ref}
      className={`qt-card${pinned ? " pinned" : ""}`}
      style={{ top: pos.top, left: pos.left }}
      role="dialog"
      aria-label={marker.card.heading}
      onMouseEnter={onKeepOpen}
      onMouseLeave={onLeave}
    >
      <div className="qt-card-top">
        <span className={`qt-card-kind ${marker.kind}`}>{KIND_LABEL[marker.kind]}</span>
        {marker.card.status && (
          <span className={`qt-card-status${marker.late ? " late" : ""}`}>{marker.card.status}</span>
        )}
      </div>
      <div className="qt-card-title">{marker.card.heading}</div>
      <div className="qt-card-meta">
        {marker.card.owner} · {fromIsoLong(marker.date)}
        {marker.card.amount !== null && ` · ${money(marker.card.amount)}`}
      </div>
      {m && actions && (
        pinned ? (
          <div className="qt-card-actions">
            <DatePicker
              className="qt-card-date"
              value={marker.date}
              format={(iso) => `Move date · ${shortDate(iso)}`}
              onChange={(d) => actions.onChangeDate(m.projectId, m.id, d)}
            />
            <button
              type="button"
              className="btn"
              onClick={() => actions.onToggleDone(m.projectId, m.id, !m.completed)}
            >
              {m.completed
                ? marker.kind === "invoice" ? "Mark not sent" : "Mark not done"
                : marker.kind === "invoice" ? "Mark sent" : "Mark done"}
            </button>
            <button
              type="button"
              className="qt-card-link"
              onClick={() => {
                onClose();
                actions.onOpenClient(m.section, m.projectId);
              }}
            >
              Open {marker.card.owner} →
            </button>
          </div>
        ) : (
          <div className="qt-card-hint">Click to change the date</div>
        )
      )}
    </div>
  );
}

function fromIsoLong(iso: string) {
  const [y, mo, d] = iso.split("-").map(Number);
  return new Date(y, mo - 1, d).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

type Row = {
  id: string;
  label: string;
  sub?: string;
  muted?: boolean;
  onClick?: () => void;
  bar: { start: string; end: string; openStart: boolean; openEnd: boolean; tone: string; title: string } | null;
  markers: Marker[];
};

function TimelineBackdrop({
  range,
  closures,
  todayIso,
}: {
  range: Range;
  closures: StudioClosure[];
  todayIso: string;
}) {
  return (
    <>
      {mondaysIn(range).map((d) => (
        <span key={d} className="qt-weekline" style={{ left: `${pct(d, range)}%` }} />
      ))}
      {closures.map((c) => (
        <span
          key={c.id}
          className="qt-closure"
          style={spanStyle(c.start_date < range.startIso ? range.startIso : c.start_date, c.end_date > range.endIso ? range.endIso : c.end_date, range)}
        />
      ))}
      {inRange(todayIso, range.startIso, range.endIso) && (
        <span className="qt-today" style={{ left: `${pct(todayIso, range)}%` }} />
      )}
    </>
  );
}

function Timeline({
  title,
  rows,
  range,
  todayIso,
  empty,
  legend,
  actions,
}: {
  title: string;
  rows: Row[];
  range: Range;
  todayIso: string;
  empty: string;
  legend: React.ReactNode;
  actions?: MarkerActions;
}) {
  const allClosures = useClosures();
  const [active, setActive] = useState<{ marker: Marker; anchor: DOMRect; pinned: boolean } | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function cancelHide() {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = null;
  }
  function show(marker: Marker, el: HTMLElement) {
    cancelHide();
    setActive((a) => (a?.pinned ? a : { marker, anchor: el.getBoundingClientRect(), pinned: false }));
  }
  function hideSoon() {
    cancelHide();
    // A short delay lets the pointer travel from the marker onto the card.
    hideTimer.current = setTimeout(() => setActive((a) => (a?.pinned ? a : null)), 120);
  }
  function pin(marker: Marker, el: HTMLElement) {
    cancelHide();
    setActive((a) =>
      a?.pinned && a.marker.id === marker.id
        ? null
        : { marker, anchor: el.getBoundingClientRect(), pinned: true }
    );
  }

  // Keep the open card in step with edits (new date, done state).
  const liveMarker = active
    ? rows.flatMap((r) => r.markers).find((m) => m.id === active.marker.id) ?? null
    : null;

  // A moved marker has a new spot on the timeline, and scrolling moves everything.
  useEffect(() => {
    if (!active) return;
    // The card is pinned to where the marker was, so it closes when the page scrolls.
    const close = (e: Event) => {
      if ((e.target as HTMLElement)?.closest?.(".date-picker-popover")) return;
      setActive(null);
    };
    window.addEventListener("scroll", close, true);
    return () => window.removeEventListener("scroll", close, true);
  }, [active]);
  const closures = allClosures.filter(
    (c) => c.end_date >= range.startIso && c.start_date <= range.endIso
  );

  return (
    <section className="qt-section">
      <div className="qt-section-head">
        <div className="section-title">{title}</div>
        <div className="qt-legend">{legend}</div>
      </div>
      {rows.length === 0 ? (
        <div className="empty-state">{empty}</div>
      ) : (
        <div className="qt-scroll">
          <div className="qt-grid">
            <div className="qt-row qt-head-row">
              <div className="qt-label" />
              <div className="qt-track qt-months">
                {monthsOf(range).map((m) => (
                  <div key={m.startIso} className="qt-month" style={spanStyle(m.startIso, m.endIso, range)}>
                    {m.label}
                  </div>
                ))}
                {closures.map((c) => (
                  <span
                    key={c.id}
                    className="qt-closure-tag"
                    style={{ left: `${pct(c.start_date < range.startIso ? range.startIso : c.start_date, range)}%` }}
                    title={`${c.label}: studio closed ${formatClosureRange(c)}`}
                  >
                    Closed
                  </span>
                ))}
              </div>
            </div>
            {rows.map((row) => (
              <div key={row.id} className={`qt-row${row.muted ? " muted" : ""}`}>
                <div className="qt-label">
                  {row.onClick ? (
                    <button type="button" className="qt-name" onClick={row.onClick}>
                      {row.label}
                    </button>
                  ) : (
                    <span className="qt-name">{row.label}</span>
                  )}
                  {row.sub && <span className="qt-sub">{row.sub}</span>}
                </div>
                <div className="qt-track">
                  <TimelineBackdrop range={range} closures={closures} todayIso={todayIso} />
                  {row.bar && (
                    <span
                      className={`qt-bar ${row.bar.tone}${row.bar.openStart ? " open-start" : ""}${
                        row.bar.openEnd ? " open-end" : ""
                      }`}
                      style={spanStyle(row.bar.start, row.bar.end, range)}
                      title={row.bar.title}
                    />
                  )}
                  {row.markers.map((m) => (
                    <button
                      type="button"
                      key={m.id}
                      className={`qt-marker ${m.kind}${m.done ? " done" : ""}${m.late ? " late" : ""}${
                        active?.marker.id === m.id ? " active" : ""
                      }`}
                      style={{ left: `${pct(m.date, range) + 50 / (daysBetween(range.startIso, range.endIso) + 1)}%` }}
                      aria-label={m.title}
                      onMouseEnter={(e) => show(m, e.currentTarget)}
                      onMouseLeave={hideSoon}
                      onFocus={(e) => show(m, e.currentTarget)}
                      onBlur={hideSoon}
                      onClick={(e) => pin(m, e.currentTarget)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {active && liveMarker && (
        <MarkerCard
          key={active.marker.id}
          marker={liveMarker}
          anchor={active.anchor}
          pinned={active.pinned}
          actions={actions}
          onClose={() => setActive(null)}
          onKeepOpen={cancelHide}
          onLeave={hideSoon}
        />
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Goals                                                               */
/* ------------------------------------------------------------------ */

function Goals({ quarter, onError }: { quarter: Quarter; onError: (msg: string) => void }) {
  const key = quarterKey(quarter);
  const [goals, setGoals] = useState<QuarterlyGoal[] | null | undefined>(undefined);
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");

  useEffect(() => {
    let live = true;
    setGoals(undefined);
    fetchQuarterlyGoals(key).then((g) => live && setGoals(g));
    return () => {
      live = false;
    };
  }, [key]);

  async function add() {
    const text = draft.trim();
    if (!text || !goals) return;
    setDraft("");
    try {
      const goal = await addQuarterlyGoal(key, text, goals.length);
      setGoals((prev) => [...(prev ?? []), goal]);
    } catch (e) {
      onError(String((e as Error).message ?? e));
    }
  }

  async function patch(id: string, p: { text?: string; done?: boolean }) {
    setGoals((prev) => prev?.map((g) => (g.id === id ? { ...g, ...p } : g)));
    try {
      await updateQuarterlyGoal(id, p);
    } catch (e) {
      onError(String((e as Error).message ?? e));
    }
  }

  async function remove(id: string) {
    setGoals((prev) => prev?.filter((g) => g.id !== id));
    try {
      await deleteQuarterlyGoal(id);
    } catch (e) {
      onError(String((e as Error).message ?? e));
    }
  }

  const done = goals?.filter((g) => g.done).length ?? 0;
  const total = goals?.length ?? 0;
  const pctDone = total ? Math.round((done / total) * 100) : 0;

  return (
    <section className="qt-section">
      <div className="qt-section-head">
        <div className="section-title">Goals for {quarterLabel(quarter)}</div>
      </div>
      {goals === undefined ? (
        <div className="empty-state">Loading…</div>
      ) : goals === null ? (
        <div className="empty-state">
          Goals will work once the quarter-view database update has run.
        </div>
      ) : (
        <>
          {total > 0 && (
            <div className="progress qt-goal-progress">
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${pctDone}%` }} />
              </div>
              <div className="progress-label">
                {done} of {total} goals done · {pctDone}%
              </div>
            </div>
          )}
          <div className="qt-goals">
            {goals.map((g) => (
              <div key={g.id} className="task-row qt-goal">
                <div
                  className={`task-check ${g.done ? "checked" : ""}`}
                  role="button"
                  aria-label={g.done ? "Mark goal not done" : "Mark goal done"}
                  onClick={() => patch(g.id, { done: !g.done })}
                />
                {editingId === g.id ? (
                  <input
                    className="add-task-input qt-goal-input"
                    value={editText}
                    autoFocus
                    onChange={(e) => setEditText(e.target.value)}
                    onBlur={() => {
                      const text = editText.trim();
                      if (text && text !== g.text) patch(g.id, { text });
                      setEditingId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                      if (e.key === "Escape") setEditingId(null);
                    }}
                  />
                ) : (
                  <div
                    className={`task-label ${g.done ? "checked" : ""}`}
                    onClick={() => {
                      setEditingId(g.id);
                      setEditText(g.text);
                    }}
                  >
                    {g.text}
                  </div>
                )}
                <button
                  type="button"
                  className="qt-remove"
                  aria-label="Delete goal"
                  onClick={() => remove(g.id)}
                >
                  ×
                </button>
              </div>
            ))}
            {total === 0 && <div className="empty-state">No goals set for this quarter yet.</div>}
          </div>
          <div className="qt-add-row">
            <input
              className="add-task-input"
              placeholder="Add a goal for the quarter…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && add()}
            />
            <button type="button" className="btn" onClick={add} disabled={!draft.trim()}>
              Add
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Invoices                                                            */
/* ------------------------------------------------------------------ */

function AmountInput({ value, onSave }: { value: number | null; onSave: (n: number | null) => void }) {
  const [text, setText] = useState(value === null ? "" : String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => setText(value === null ? "" : String(value)), [value]);
  return (
    <input
      className="add-task-input qt-amount"
      inputMode="decimal"
      placeholder="Amount"
      value={focused || value === null ? text : money(value)}
      onFocus={() => setFocused(true)}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        setFocused(false);
        const cleaned = text.replace(/[$,\s]/g, "");
        const n = cleaned === "" ? null : Number(cleaned);
        if (n !== null && !Number.isFinite(n)) {
          setText(value === null ? "" : String(value));
          return;
        }
        if (n !== value) onSave(n);
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

function Invoices({
  invoices,
  range,
  todayIso,
  clients,
  onSelectProject,
  onToggleSent,
  onUpdateInvoice,
  onAddInvoice,
}: {
  invoices: { project: Project; m: Milestone }[];
  range: Range;
  todayIso: string;
  clients: Project[];
  onSelectProject: (section: string, projectId: string) => void;
  onToggleSent: (projectId: string, milestoneId: string, completed: boolean) => void;
  onUpdateInvoice: (projectId: string, milestoneId: string, patch: { amount?: number | null; paid?: boolean }) => void;
  onAddInvoice: (projectId: string, title: string, date: string, amount: number | null) => Promise<void>;
}) {
  const [clientId, setClientId] = useState("");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [amount, setAmount] = useState("");
  const [adding, setAdding] = useState(false);

  const total = invoices.reduce((s, { m }) => s + (amountOf(m) ?? 0), 0);
  const paid = invoices.reduce((s, { m }) => s + (m.paid ? amountOf(m) ?? 0 : 0), 0);
  const unpriced = invoices.filter(({ m }) => amountOf(m) === null).length;

  const months = monthsOf(range).map((mo) => ({
    ...mo,
    items: invoices.filter(({ m }) => m.date >= mo.startIso && m.date <= mo.endIso),
  }));

  async function add() {
    const n = amount.trim() === "" ? null : Number(amount.replace(/[$,\s]/g, ""));
    if (!clientId || !title.trim() || !date || (n !== null && !Number.isFinite(n))) return;
    setAdding(true);
    try {
      await onAddInvoice(clientId, title.trim(), date, n);
      setTitle("");
      setDate("");
      setAmount("");
    } finally {
      setAdding(false);
    }
  }

  return (
    <section className="qt-section">
      <div className="qt-section-head">
        <div className="section-title">Invoices</div>
        <div className="qt-totals">
          <span>
            <b>{money(total)}</b> invoiced
          </span>
          <span>
            <b>{money(paid)}</b> paid
          </span>
          <span className={total - paid > 0 ? "qt-owed" : ""}>
            <b>{money(total - paid)}</b> outstanding
          </span>
        </div>
      </div>
      {unpriced > 0 && (
        <div className="qt-note">
          {unpriced} {unpriced === 1 ? "invoice has" : "invoices have"} no amount yet, so the totals are
          short.
        </div>
      )}
      {months.map((mo) => (
        <div key={mo.startIso} className="qt-invoice-month">
          <div className="qt-month-label">
            {mo.label}
            {mo.items.length > 0 && (
              <span>{money(mo.items.reduce((s, { m }) => s + (amountOf(m) ?? 0), 0))}</span>
            )}
          </div>
          {mo.items.length === 0 ? (
            <div className="qt-none">No invoices.</div>
          ) : (
            mo.items.map(({ project, m }) => {
              const overdue = !m.paid && m.date < todayIso;
              return (
                <div key={m.id} className="task-row qt-invoice">
                  <div
                    className={`task-check ${m.completed ? "checked" : ""}`}
                    role="button"
                    title={m.completed ? "Sent" : "Mark sent"}
                    aria-label={m.completed ? "Mark not sent" : "Mark sent"}
                    onClick={() => onToggleSent(project.id, m.id, !m.completed)}
                  />
                  <div className="qt-invoice-main">
                    <button
                      type="button"
                      className="qt-client-link"
                      onClick={() => onSelectProject(project.section, project.id)}
                    >
                      {project.name}
                    </button>
                    <span className="qt-invoice-title">{plainText(m.title)}</span>
                  </div>
                  <span className={`qt-invoice-date${overdue ? " late" : ""}`}>{shortDate(m.date)}</span>
                  <AmountInput
                    value={amountOf(m)}
                    onSave={(n) => onUpdateInvoice(project.id, m.id, { amount: n })}
                  />
                  <button
                    type="button"
                    className={`qt-paid${m.paid ? " on" : ""}`}
                    onClick={() => onUpdateInvoice(project.id, m.id, { paid: !m.paid })}
                  >
                    {m.paid ? "Paid" : m.completed ? "Unpaid" : "Not sent"}
                  </button>
                </div>
              );
            })
          )}
        </div>
      ))}
      <div className="qt-add-row qt-add-invoice">
        <select className="upcoming-select" value={clientId} onChange={(e) => setClientId(e.target.value)}>
          <option value="">Client…</option>
          {clients.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input
          className="add-task-input"
          placeholder="Invoice, e.g. 50% on delivery"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <DatePicker value={date} onChange={setDate} placeholder="Date" />
        <input
          className="add-task-input qt-amount"
          inputMode="decimal"
          placeholder="Amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        <button
          type="button"
          className="btn"
          onClick={add}
          disabled={adding || !clientId || !title.trim() || !date}
        >
          Add invoice
        </button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Quarter in review                                                   */
/* ------------------------------------------------------------------ */

type ReviewNumbers = {
  meetings: number;
  milestonesHit: number;
  milestonesDue: number;
  tasksDone: number;
  newProjects: number;
  won: number | null;
  lost: number | null;
  leads: number;
};

function reviewFor(
  projects: Project[],
  activity: QuarterActivity,
  range: Range
): ReviewNumbers {
  const inQ = (iso: string | null | undefined) => inRange(iso, range.startIso, range.endIso);
  const milestones = projects.flatMap((p) => p.timeline_milestones).filter((m) => m.kind === "milestone" && inQ(m.date));
  const tasks = projects.flatMap((p) => p.tasks).filter((t) => !t.hidden && t.done);
  const tasksDone = tasks.filter((t) =>
    t.done_at ? inQ(torontoDate(t.done_at)) : inQ(t.due_date)
  ).length;
  const events = activity.events?.filter((e) => inQ(torontoDate(e.created_at)));
  return {
    meetings: activity.meetings.filter((m) => inQ(torontoDate(m.met_at))).length,
    milestonesHit: milestones.filter((m) => m.completed).length,
    milestonesDue: milestones.length,
    tasksDone,
    newProjects: projects.filter(
      (p) => inQ(torontoDate(p.created_at)) && p.section !== "Pipeline"
    ).length,
    won: events
      ? events.filter(
          (e) =>
            e.to_stage === "closed_won" ||
            (e.from_section === "Pipeline" && e.to_section !== "Pipeline" && e.to_section !== ARCHIVED_SECTION)
        ).length
      : null,
    lost: events ? events.filter((e) => e.to_stage && CLOSED_LOST.includes(e.to_stage)).length : null,
    leads: activity.leads.filter((l) => inQ(torontoDate(l.created_at))).length,
  };
}

function Change({ now, before }: { now: number; before: number }) {
  const diff = now - before;
  if (diff === 0) return <span className="qt-change">same</span>;
  return (
    <span className={`qt-change ${diff > 0 ? "up" : "down"}`}>
      {diff > 0 ? "+" : "−"}
      {Math.abs(diff)}
    </span>
  );
}

function Review({
  projects,
  quarter,
  range,
  isCurrent,
}: {
  projects: Project[];
  quarter: Quarter;
  range: Range;
  isCurrent: boolean;
}) {
  const prevQuarter = shiftQuarter(quarter, -1);
  const prevRange = quarterRange(prevQuarter);
  const [activity, setActivity] = useState<QuarterActivity | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setActivity(null);
    setError(null);
    fetchQuarterActivity(prevRange.startIso, range.endIso)
      .then((a) => live && setActivity(a))
      .catch((e) => live && setError(String((e as Error).message ?? e)));
    return () => {
      live = false;
    };
  }, [prevRange.startIso, range.endIso]);

  const nameOf = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);

  if (error) return <div className="empty-state">{error}</div>;
  if (!activity)
    return (
      <section className="qt-section">
        <div className="section-title">Quarter in review</div>
        <div className="empty-state">Loading…</div>
      </section>
    );

  const cur = reviewFor(projects, activity, range);
  const prev = reviewFor(projects, activity, prevRange);

  const lines: { label: string; now: string; before: string; diff?: [number, number] }[] = [
    { label: "Client meetings", now: String(cur.meetings), before: String(prev.meetings), diff: [cur.meetings, prev.meetings] },
    {
      label: "Milestones hit",
      now: `${cur.milestonesHit} of ${cur.milestonesDue}`,
      before: `${prev.milestonesHit} of ${prev.milestonesDue}`,
      diff: [cur.milestonesHit, prev.milestonesHit],
    },
    { label: "Tasks done", now: String(cur.tasksDone), before: String(prev.tasksDone), diff: [cur.tasksDone, prev.tasksDone] },
    { label: "New projects", now: String(cur.newProjects), before: String(prev.newProjects), diff: [cur.newProjects, prev.newProjects] },
    {
      label: "Pipeline won",
      now: cur.won === null ? "Not tracked yet" : String(cur.won),
      before: prev.won === null ? "Not tracked yet" : String(prev.won),
      diff: cur.won !== null && prev.won !== null ? [cur.won, prev.won] : undefined,
    },
    {
      label: "Pipeline lost",
      now: cur.lost === null ? "Not tracked yet" : String(cur.lost),
      before: prev.lost === null ? "Not tracked yet" : String(prev.lost),
      diff: cur.lost !== null && prev.lost !== null ? [cur.lost, prev.lost] : undefined,
    },
    { label: "New leads and suggestions", now: String(cur.leads), before: String(prev.leads), diff: [cur.leads, prev.leads] },
  ];

  const perClient = new Map<string, number>();
  for (const m of activity.meetings) {
    if (!inRange(torontoDate(m.met_at), range.startIso, range.endIso)) continue;
    perClient.set(m.project_id, (perClient.get(m.project_id) ?? 0) + 1);
  }
  const clientCounts = [...perClient.entries()]
    .map(([id, n]) => ({ name: nameOf.get(id) ?? "Removed client", n }))
    .sort((a, b) => b.n - a.n);
  const maxCount = clientCounts[0]?.n ?? 0;

  return (
    <section className="qt-section">
      <div className="qt-section-head">
        <div className="section-title">Quarter in review{isCurrent ? " so far" : ""}</div>
      </div>
      <div className="qt-review">
        <table className="qt-review-table">
          <thead>
            <tr>
              <th />
              <th>{quarterLabel(quarter)}</th>
              <th>{quarterLabel(prevQuarter)}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.label}>
                <td>{l.label}</td>
                <td className="qt-num">{l.now}</td>
                <td className="qt-num qt-before">{l.before}</td>
                <td>{l.diff && <Change now={l.diff[0]} before={l.diff[1]} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="qt-meetings">
          <div className="qt-month-label">Meetings by client</div>
          {clientCounts.length === 0 ? (
            <div className="qt-none">No client meetings yet.</div>
          ) : (
            clientCounts.map((c) => (
              <div key={c.name} className="qt-meeting-row">
                <span className="qt-meeting-name">{c.name}</span>
                <span className="qt-meeting-bar">
                  <span style={{ width: `${(c.n / maxCount) * 100}%` }} />
                </span>
                <span className="qt-meeting-n">{c.n}</span>
              </div>
            ))
          )}
        </div>
      </div>
      {cur.won === null && (
        <div className="qt-note">Pipeline wins and losses are counted from when the quarter-view database update runs.</div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function QuarterView({
  projects,
  contractors,
  onSelectProject,
  onSelectContractors,
  onToggleMilestoneCompleted,
  onChangeMilestoneDate,
  onUpdateInvoice,
  onAddInvoice,
  onError,
}: {
  projects: Project[];
  contractors: Contractor[];
  onSelectProject: (section: string, projectId: string) => void;
  onSelectContractors: () => void;
  onToggleMilestoneCompleted: (projectId: string, milestoneId: string, completed: boolean) => void;
  onChangeMilestoneDate: (projectId: string, milestoneId: string, date: string) => void;
  onUpdateInvoice: (projectId: string, milestoneId: string, patch: { amount?: number | null; paid?: boolean }) => void;
  onAddInvoice: (projectId: string, title: string, date: string, amount: number | null) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const markerActions: MarkerActions = {
    onChangeDate: onChangeMilestoneDate,
    onToggleDone: onToggleMilestoneCompleted,
    onOpenClient: onSelectProject,
  };
  const todayIso = toIso(new Date());
  const thisQuarter = quarterOf(new Date());
  const [quarter, setQuarter] = useState<Quarter>(thisQuarter);
  const range = quarterRange(quarter);
  const isCurrent = sameQuarter(quarter, thisQuarter);
  const inQ = (iso: string | null | undefined) => inRange(iso, range.startIso, range.endIso);

  const sectionRank = new Map(sectionsInOrder(projects).map((s, i) => [s, i]));

  // Clients: every live, non-pipeline client, plus any client (even archived
  // or pipeline) with a milestone or invoice dated in the quarter.
  const clientRows: Row[] = projects
    .filter((p) => {
      const dated = p.timeline_milestones.some((m) => inQ(m.date));
      const live = p.section !== ARCHIVED_SECTION && p.section !== "Pipeline";
      const startedBy = torontoDate(p.created_at) <= range.endIso;
      return dated || (live && startedBy);
    })
    .sort((a, b) => (sectionRank.get(a.section) ?? 99) - (sectionRank.get(b.section) ?? 99))
    .map((p) => {
      const dates = p.timeline_milestones.map((m) => m.date).sort();
      const created = torontoDate(p.created_at);
      const first = dates[0] && dates[0] < created ? dates[0] : created;
      const live = p.section !== ARCHIVED_SECTION;
      let last = dates[dates.length - 1] ?? created;
      const ongoing = live && last < todayIso;
      if (ongoing) last = todayIso;
      const visible = first <= range.endIso && last >= range.startIso;
      const markers: Marker[] = p.timeline_milestones
        .filter((m) => inQ(m.date))
        .map((m) => ({
          id: m.id,
          date: m.date,
          kind: m.kind,
          done: m.kind === "invoice" ? !!m.paid : m.completed,
          late: !m.completed && m.date < todayIso,
          title: `${p.name}, ${shortDate(m.date)}: ${plainText(m.title)}`,
          card: {
            heading: plainText(m.title),
            owner: p.name,
            status:
              m.kind === "invoice"
                ? m.paid ? "Paid" : m.completed ? "Sent" : m.date < todayIso ? "Not sent, late" : "Not sent"
                : m.completed ? "Done" : m.date < todayIso ? "Late" : null,
            amount: m.kind === "invoice" ? amountOf(m) : null,
          },
          milestone: { projectId: p.id, section: p.section, id: m.id, completed: m.completed },
        }));
      return {
        id: p.id,
        label: p.name,
        sub: p.section,
        muted: !live,
        onClick: () => onSelectProject(p.section, p.id),
        bar: visible
          ? {
              start: first < range.startIso ? range.startIso : first,
              end: last > range.endIso ? range.endIso : last,
              openStart: first < range.startIso,
              openEnd: last > range.endIso || ongoing,
              tone: p.section === "Wrapping" ? "tone-wrap" : p.section === "Internal" ? "tone-internal" : "tone-client",
              title: `${p.name}: ${shortDate(first)} to ${ongoing ? "now, no dates past today" : shortDate(last)}`,
            }
          : null,
        markers,
      };
    });

  // Contractors: anyone whose dates overlap the quarter. Archived ones only
  // show for quarters they actually worked in.
  const contractorRows: Row[] = contractors
    .map((c) => {
      const start = c.start_date ?? range.startIso;
      const openEnded = c.full_time || !c.end_date;
      const end = openEnded ? (isContractorArchived(c) ? start : range.endIso) : c.end_date!;
      return { c, start, end, openEnded };
    })
    .filter(({ start, end, c }) => {
      if (isContractorArchived(c) && !c.end_date) return false;
      return start <= range.endIso && end >= range.startIso;
    })
    .sort((a, b) => a.start.localeCompare(b.start))
    .map(({ c, start, end, openEnded }) => {
      const markers: Marker[] = [];
      if (c.end_date && !c.full_time && inQ(c.end_date)) {
        markers.push({
          id: `${c.id}-end`,
          date: c.end_date,
          kind: "end",
          done: c.end_date < todayIso,
          late: false,
          title: `${c.name}: contract ends ${shortDate(c.end_date)}`,
          card: {
            heading: `${c.name}'s contract ends`,
            owner: c.role ?? c.name,
            status: c.end_date < todayIso ? "Ended" : null,
            amount: null,
          },
        });
      }
      return {
        id: c.id,
        label: c.name,
        sub: c.role ?? (c.full_time ? "Full-time" : undefined),
        muted: isContractorArchived(c),
        onClick: onSelectContractors,
        bar: {
          start: start < range.startIso ? range.startIso : start,
          end: end > range.endIso ? range.endIso : end,
          openStart: !c.start_date || start < range.startIso,
          openEnd: openEnded || end > range.endIso,
          tone: c.full_time ? "tone-fulltime" : "tone-contract",
          title: `${c.name}${c.role ? `, ${c.role}` : ""}: ${c.start_date ? shortDate(c.start_date) : "no start date"} to ${
            c.full_time ? "ongoing (full-time)" : c.end_date ? shortDate(c.end_date) : "no end date"
          }`,
        },
        markers,
      };
    });

  const invoices = projects
    .flatMap((p) => p.timeline_milestones.filter((m) => m.kind === "invoice" && inQ(m.date)).map((m) => ({ project: p, m })))
    .sort((a, b) => a.m.date.localeCompare(b.m.date));
  const milestonesInQ = projects.flatMap((p) => p.timeline_milestones).filter((m) => m.kind === "milestone" && inQ(m.date));
  const milestonesHit = milestonesInQ.filter((m) => m.completed).length;
  const milestonesLate = milestonesInQ.filter((m) => !m.completed && m.date < todayIso).length;
  const invoiced = invoices.reduce((s, { m }) => s + (amountOf(m) ?? 0), 0);
  const paid = invoices.reduce((s, { m }) => s + (m.paid ? amountOf(m) ?? 0 : 0), 0);
  const weeksLeft = isCurrent ? Math.max(Math.ceil((daysBetween(todayIso, range.endIso) + 1) / 7), 0) : 0;

  const liveClients = projects.filter((p) => p.section !== ARCHIVED_SECTION);

  return (
    <div className="quarter-view">
      <div className="page-header">
        <div className="header-left">
          <div className="week-label">
            {shortDate(range.startIso)} to {shortDate(range.endIso)}
            {isCurrent ? ` · ${weeksLeft} ${weeksLeft === 1 ? "week" : "weeks"} left` : ""}
          </div>
          <div className="week-title">{quarterLabel(quarter)}</div>
        </div>
        <div className="header-actions">
          <button type="button" className="btn" onClick={() => setQuarter((q) => shiftQuarter(q, -1))}>
            ← Prev
          </button>
          {!isCurrent && (
            <button type="button" className="btn" onClick={() => setQuarter(thisQuarter)}>
              This quarter
            </button>
          )}
          <button type="button" className="btn" onClick={() => setQuarter((q) => shiftQuarter(q, 1))}>
            Next →
          </button>
        </div>
      </div>

      <div className="stats">
        <div className="stat">
          <div className="stat-n">{clientRows.filter((r) => !r.muted).length}</div>
          <div className="stat-l">Clients this quarter</div>
        </div>
        <div className={`stat${milestonesLate ? " stat-alert" : ""}`}>
          <div className="stat-n">
            {milestonesHit}/{milestonesInQ.length}
          </div>
          <div className="stat-l">Milestones hit{milestonesLate ? ` · ${milestonesLate} late` : ""}</div>
        </div>
        <div className="stat">
          <div className="stat-n">{money(invoiced)}</div>
          <div className="stat-l">Invoiced</div>
        </div>
        <div className="stat">
          <div className="stat-n">{money(paid)}</div>
          <div className="stat-l">Paid</div>
        </div>
      </div>

      <Timeline
        title="Client timeline"
        rows={clientRows}
        range={range}
        todayIso={todayIso}
        empty="No clients with work in this quarter."
        actions={markerActions}
        legend={
          <>
            <span className="qt-key"><i className="qt-marker milestone static" /> Milestone</span>
            <span className="qt-key"><i className="qt-marker invoice static" /> Invoice</span>
            <span className="qt-key"><i className="qt-marker milestone late static" /> Late</span>
            <span className="qt-key"><i className="qt-closure-key" /> Studio closed</span>
          </>
        }
      />

      <Timeline
        title="Contractor timeline"
        rows={contractorRows}
        range={range}
        todayIso={todayIso}
        empty="No contractors booked in this quarter."
        legend={
          <>
            <span className="qt-key"><i className="qt-bar-key tone-fulltime" /> Full-time</span>
            <span className="qt-key"><i className="qt-bar-key tone-contract" /> Contract</span>
            <span className="qt-key"><i className="qt-marker end static" /> Contract ends</span>
          </>
        }
      />

      <Goals quarter={quarter} onError={onError} />

      <Invoices
        invoices={invoices}
        range={range}
        todayIso={todayIso}
        clients={liveClients}
        onSelectProject={onSelectProject}
        onToggleSent={onToggleMilestoneCompleted}
        onUpdateInvoice={onUpdateInvoice}
        onAddInvoice={onAddInvoice}
      />

      <Review projects={projects} quarter={quarter} range={range} isCurrent={isCurrent} />
    </div>
  );
}
