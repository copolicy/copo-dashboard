import { supabase } from "./supabase";
import type {
  DiscussionPoint,
  Blocker,
  ClientDetail,
  ClientLink,
  ClientMeeting,
  Contractor,
  IntakeDraft,
  KeyIntelItem,
  QuarterActivity,
  QuarterlyGoal,
  Milestone,
  MilestoneKind,
  PipelineStage,
  Project,
  ProjectPhase,
  Status,
  StudioClosure,
  SuggestedClient,
  SuggestionStatus,
  Task,
  Week,
} from "./types";

export async function fetchProjects(): Promise<Project[]> {
  const { data, error } = await supabase
    .from("projects")
    .select("*, tasks(*), blockers(*), timeline_milestones(*), upcoming_meetings(*)")
    .order("created_at", { ascending: true });

  if (error) throw error;
  return sortProjects((data ?? []) as unknown as Project[]);
}

// Manual sidebar order first (sort_order), then oldest first for anything
// that has never been dragged into place.
export function sortProjects(projects: Project[]): Project[] {
  return [...projects].sort((a, b) => {
    const ao = a.sort_order ?? Number.MAX_SAFE_INTEGER;
    const bo = b.sort_order ?? Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return a.created_at.localeCompare(b.created_at);
  });
}

// Saves a new order for the given projects (one sidebar section).
export async function setProjectOrder(orderedIds: string[]) {
  const results = await Promise.all(
    orderedIds.map((id, i) =>
      supabase.from("projects").update({ sort_order: i }).eq("id", id)
    )
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) {
    if (failed.error.message.includes("sort_order")) {
      throw new Error(
        "Sidebar order can't be saved yet: the projects.sort_order column still needs adding in Supabase."
      );
    }
    throw failed.error;
  }
}

export async function addProject(input: {
  name: string;
  section: string;
  status: Status;
  team: string[];
  pipeline_stage?: PipelineStage | null;
}) {
  const { data, error } = await supabase
    .from("projects")
    .insert(input)
    .select("*, tasks(*), blockers(*), timeline_milestones(*)")
    .single();

  if (error) throw error;
  return data as unknown as Project;
}

export async function setPipelineStage(
  projectId: string,
  stage: PipelineStage
) {
  const { error } = await supabase
    .from("projects")
    .update({ pipeline_stage: stage })
    .eq("id", projectId);

  if (error) throw error;
}

export async function moveToActive(projectId: string) {
  const { error } = await supabase
    .from("projects")
    .update({
      status: "active",
      section: "Active clients",
      pipeline_stage: null,
    })
    .eq("id", projectId);

  if (error) throw error;
}

// Moves a project to another sidebar section, keeping its status in step:
// Wrapping -> wrapping, Pipeline -> pipeline (starting at "talks"),
// Active clients / Internal -> active (a retainer stays a retainer).
// Archived keeps whatever status it had.
export function statusForSection(
  section: string,
  current: Status
): { status: Status; pipeline_stage: PipelineStage | null } {
  if (section === "Wrapping") return { status: "wrapping", pipeline_stage: null };
  if (section === "Pipeline") return { status: "pipeline", pipeline_stage: "talks" };
  if (section === "Archived") return { status: current, pipeline_stage: null };
  return { status: current === "retainer" ? "retainer" : "active", pipeline_stage: null };
}

export async function moveProject(projectId: string, section: string, current: Status) {
  const { error } = await supabase
    .from("projects")
    .update({ section, ...statusForSection(section, current) })
    .eq("id", projectId);

  if (error) throw error;
}

export async function setProjectPhase(
  projectId: string,
  phase: ProjectPhase | null
) {
  const { error } = await supabase
    .from("projects")
    .update({ project_phase: phase })
    .eq("id", projectId);

  if (error) throw error;
}

export async function setWorkspaceUrl(projectId: string, url: string | null) {
  const { error } = await supabase
    .from("projects")
    .update({ workspace_url: url })
    .eq("id", projectId);

  if (error) throw error;
}

export async function addTask(
  projectId: string,
  title: string,
  week: Week,
  dueDate: string | null = null
) {
  const { data, error } = await supabase
    .from("tasks")
    .insert({
      project_id: projectId,
      title,
      week,
      due_date: dueDate,
      manually_edited: true,
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function setTaskDone(taskId: string, done: boolean) {
  const { error } = await supabase
    .from("tasks")
    .update({ done, manually_edited: true })
    .eq("id", taskId);

  if (error) throw error;
}

export async function updateTaskTitle(taskId: string, title: string) {
  const { error } = await supabase
    .from("tasks")
    .update({ title, manually_edited: true })
    .eq("id", taskId);

  if (error) throw error;
}

export async function setTaskWeek(taskId: string, week: Week) {
  const { error } = await supabase
    .from("tasks")
    .update({ week, week_set_at: new Date().toISOString(), manually_edited: true })
    .eq("id", taskId);

  if (error) throw error;
}

export async function setTaskDueDate(taskId: string, dueDate: string | null) {
  const { error } = await supabase
    .from("tasks")
    .update({ due_date: dueDate, manually_edited: true })
    .eq("id", taskId);

  if (error) throw error;
}

// Tasks synced from Asana are hidden rather than deleted, so the daily
// Asana sync doesn't add them straight back.
export async function deleteTask(taskId: string, fromAsana = false) {
  const { error } = fromAsana
    ? await supabase.from("tasks").update({ hidden: true }).eq("id", taskId)
    : await supabase.from("tasks").delete().eq("id", taskId);
  if (error) throw error;
}

export async function updateBlockerText(blockerId: string, text: string) {
  const { error } = await supabase
    .from("blockers")
    .update({ text, manually_edited: true })
    .eq("id", blockerId);

  if (error) throw error;
}

export async function resolveBlocker(blockerId: string) {
  const { error } = await supabase
    .from("blockers")
    .update({ resolved: true, manually_edited: true })
    .eq("id", blockerId);

  if (error) throw error;
}

export async function addMilestone(
  projectId: string,
  title: string,
  date: string,
  kind: MilestoneKind,
  amount: number | null = null
) {
  const row: Record<string, unknown> = { project_id: projectId, title, date, kind };
  if (amount !== null) row.amount = amount;
  const { data, error } = await supabase
    .from("timeline_milestones")
    .insert(row)
    .select()
    .single();

  if (error) {
    if (amount !== null && error.message.includes("amount")) {
      throw new Error(
        "Invoice amounts can't be saved yet: the quarter-view migration in supabase/schema.sql still needs running. Add it without an amount for now."
      );
    }
    throw error;
  }
  return data;
}

export async function setMilestoneCompleted(
  milestoneId: string,
  completed: boolean
) {
  const { error } = await supabase
    .from("timeline_milestones")
    .update({ completed })
    .eq("id", milestoneId);

  if (error) throw error;
}

export async function setMilestoneDate(milestoneId: string, date: string) {
  const { error } = await supabase
    .from("timeline_milestones")
    .update({ date })
    .eq("id", milestoneId);

  if (error) throw error;
}

export async function deleteMilestone(milestoneId: string) {
  const { error } = await supabase
    .from("timeline_milestones")
    .delete()
    .eq("id", milestoneId);

  if (error) throw error;
}

export async function fetchContractors(): Promise<Contractor[]> {
  const { data, error } = await supabase
    .from("contractors")
    .select("*")
    .order("created_at", { ascending: true });

  if (error) throw error;
  return (data ?? []) as Contractor[];
}

export async function addContractor(input: {
  name: string;
  role: string | null;
  start_date: string | null;
  end_date: string | null;
  full_time: boolean;
}) {
  const { data, error } = await supabase
    .from("contractors")
    .insert(input)
    .select()
    .single();

  if (error) throw error;
  return data as Contractor;
}

export async function updateContractor(
  contractorId: string,
  input: {
    name: string;
    role: string | null;
    start_date: string | null;
    end_date: string | null;
    full_time: boolean;
  }
) {
  const { data, error } = await supabase
    .from("contractors")
    .update(input)
    .eq("id", contractorId)
    .select()
    .single();

  if (error) throw error;
  return data as Contractor;
}

export async function setContractorArchived(contractorId: string, archived: boolean) {
  const { error } = await supabase
    .from("contractors")
    .update({ archived })
    .eq("id", contractorId);

  if (error) throw error;
}

export async function deleteContractor(contractorId: string) {
  const { error } = await supabase
    .from("contractors")
    .delete()
    .eq("id", contractorId);

  if (error) throw error;
}

// Creates a project from the intake form, along with its milestones,
// tasks and blockers, and returns it in the same shape fetchProjects uses.
export async function createProjectFromIntake(
  draft: IntakeDraft
): Promise<Project> {
  const { data: project, error } = await supabase
    .from("projects")
    .insert({
      name: draft.name,
      section: "Active clients",
      status: draft.status,
      team: draft.team,
      project_phase: draft.project_phase,
      workspace_url: draft.workspace_url || null,
    })
    .select()
    .single();
  if (error) throw error;

  const projectId = project.id as string;

  async function insertRows<T>(table: string, rows: object[]): Promise<T[]> {
    if (rows.length === 0) return [];
    const { data, error } = await supabase.from(table).insert(rows).select();
    if (error) throw error;
    return (data ?? []) as T[];
  }

  const [milestones, tasks, blockers] = await Promise.all([
    insertRows<Milestone>(
      "timeline_milestones",
      draft.milestones.map((m) => ({ project_id: projectId, ...m }))
    ),
    insertRows<Task>(
      "tasks",
      draft.tasks.map((t) => ({
        project_id: projectId,
        ...t,
        manually_edited: true,
      }))
    ),
    insertRows<Blocker>(
      "blockers",
      draft.blockers.map((text) => ({
        project_id: projectId,
        text,
        manually_edited: true,
      }))
    ),
  ]);

  return {
    ...(project as Project),
    timeline_milestones: milestones,
    tasks,
    blockers,
  };
}

// Key intel lives in its own table so it can be refreshed from meeting
// notes without a code change. Returns null if the table does not exist yet.
export async function fetchKeyIntel(): Promise<KeyIntelItem[] | null> {
  const { data, error } = await supabase
    .from("key_intel")
    .select("*")
    .eq("retired", false)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) return null;
  return (data ?? []) as KeyIntelItem[];
}

// Everything shown on a client's own page beyond the project card.
export async function fetchClientDetail(projectId: string): Promise<ClientDetail> {
  const [links, meetings, insights] = await Promise.all([
    supabase
      .from("client_links")
      .select("*")
      .eq("project_id", projectId)
      .order("created_at", { ascending: true }),
    supabase
      .from("client_meetings")
      .select("*")
      .eq("project_id", projectId)
      .order("met_at", { ascending: false }),
    supabase
      .from("client_insights")
      .select("*")
      .eq("project_id", projectId)
      .eq("retired", false)
      .order("sort_order", { ascending: true }),
  ]);
  for (const r of [links, meetings, insights]) if (r.error) throw r.error;
  return {
    links: (links.data ?? []) as ClientDetail["links"],
    meetings: (meetings.data ?? []) as ClientDetail["meetings"],
    insights: (insights.data ?? []) as ClientDetail["insights"],
  };
}

export async function addClientLink(projectId: string, label: string, url: string) {
  const { data, error } = await supabase
    .from("client_links")
    .insert({ project_id: projectId, label, url })
    .select()
    .single();
  if (error) throw error;
  return data as ClientLink;
}

export async function deleteClientLink(linkId: string) {
  const { error } = await supabase.from("client_links").delete().eq("id", linkId);
  if (error) throw error;
}

export async function setProjectNotes(projectId: string, notes: string) {
  const notes_updated_at = new Date().toISOString();
  const { error } = await supabase
    .from("projects")
    .update({ notes, notes_updated_at })
    .eq("id", projectId);
  if (error) throw error;
  return notes_updated_at;
}

export async function fetchRecentMeetings(days: number): Promise<ClientMeeting[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("client_meetings")
    .select("*")
    .gte("met_at", since)
    .order("met_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as ClientMeeting[];
}

// Clients the sync noticed but didn't create. Returns [] if the table is missing.
export async function fetchSuggestedClients(): Promise<SuggestedClient[]> {
  const { data, error } = await supabase
    .from("suggested_clients")
    .select("*")
    .eq("status", "new")
    .order("created_at", { ascending: false });
  if (error) return [];
  return (data ?? []) as SuggestedClient[];
}

export async function setSuggestionStatus(id: string, status: SuggestionStatus) {
  const { error } = await supabase
    .from("suggested_clients")
    .update({ status })
    .eq("id", id);
  if (error) throw error;
}

// Studio closures, oldest first. Returns [] if the table is missing.
export async function fetchStudioClosures(): Promise<StudioClosure[]> {
  const { data, error } = await supabase
    .from("studio_closures")
    .select("*")
    .order("start_date", { ascending: true });
  if (error) return [];
  return (data ?? []) as StudioClosure[];
}

// Things to cover with Adam, per client. Pass a project id for one client,
// or leave it out for every client.
export async function fetchDiscussionPoints(projectId?: string): Promise<DiscussionPoint[]> {
  let q = supabase.from("discussion_points").select("*").order("created_at", { ascending: true });
  if (projectId) q = q.eq("project_id", projectId);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as DiscussionPoint[];
}

export async function addDiscussionPoint(projectId: string, text: string) {
  const { data, error } = await supabase
    .from("discussion_points")
    .insert({ project_id: projectId, text })
    .select()
    .single();
  if (error) throw error;
  return data as DiscussionPoint;
}

export async function setDiscussionPointDone(id: string, done: boolean) {
  const { error } = await supabase
    .from("discussion_points")
    .update({ done, done_at: done ? new Date().toISOString() : null })
    .eq("id", id);
  if (error) throw error;
}

export async function updateDiscussionPointText(id: string, text: string) {
  const { error } = await supabase.from("discussion_points").update({ text }).eq("id", id);
  if (error) throw error;
}

export async function deleteDiscussionPoint(id: string) {
  const { error } = await supabase.from("discussion_points").delete().eq("id", id);
  if (error) throw error;
}

// Invoice amount and paid state, shown on the Quarter view.
export async function updateInvoice(
  milestoneId: string,
  patch: { amount?: number | null; paid?: boolean }
) {
  const { error } = await supabase.from("timeline_milestones").update(patch).eq("id", milestoneId);
  if (error) {
    if (/amount|paid/.test(error.message)) {
      throw new Error(
        "Invoice amounts can't be saved yet: the quarter-view migration in supabase/schema.sql still needs running."
      );
    }
    throw error;
  }
}

// Goals for one quarter. Returns null if the table doesn't exist yet.
export async function fetchQuarterlyGoals(quarter: string): Promise<QuarterlyGoal[] | null> {
  const { data, error } = await supabase
    .from("quarterly_goals")
    .select("*")
    .eq("quarter", quarter)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) return null;
  return (data ?? []) as QuarterlyGoal[];
}

export async function addQuarterlyGoal(quarter: string, text: string, sortOrder: number) {
  const { data, error } = await supabase
    .from("quarterly_goals")
    .insert({ quarter, text, sort_order: sortOrder })
    .select()
    .single();
  if (error) throw error;
  return data as QuarterlyGoal;
}

export async function updateQuarterlyGoal(id: string, patch: { text?: string; done?: boolean }) {
  const { error } = await supabase.from("quarterly_goals").update(patch).eq("id", id);
  if (error) throw error;
}

export async function deleteQuarterlyGoal(id: string) {
  const { error } = await supabase.from("quarterly_goals").delete().eq("id", id);
  if (error) throw error;
}

// Meetings, client moves and new leads between two dates (YYYY-MM-DD, inclusive).
// events is null when the project_events table doesn't exist yet.
export async function fetchQuarterActivity(fromIso: string, toIso: string): Promise<QuarterActivity> {
  const from = `${fromIso}T00:00:00`;
  const to = `${toIso}T23:59:59`;
  const [meetings, events, leads] = await Promise.all([
    supabase.from("client_meetings").select("project_id, met_at").gte("met_at", from).lte("met_at", to),
    supabase.from("project_events").select("*").gte("created_at", from).lte("created_at", to),
    supabase
      .from("suggested_clients")
      .select("name, source, created_at")
      .gte("created_at", from)
      .lte("created_at", to),
  ]);
  if (meetings.error) throw meetings.error;
  return {
    meetings: (meetings.data ?? []) as QuarterActivity["meetings"],
    events: events.error ? null : ((events.data ?? []) as QuarterActivity["events"]),
    leads: leads.error ? [] : ((leads.data ?? []) as QuarterActivity["leads"]),
  };
}
