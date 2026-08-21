#!/usr/bin/env bun
import { homedir } from "node:os";
import { join } from "node:path";
import { readFileSync, existsSync } from "node:fs";

const API = "https://api.linear.app/graphql";

type Config = { defaultWorkspace: string; workspaces: Record<string, { apiKey: string }> };

function loadConfig(): Config {
  const p = join(homedir(), ".lmux", "config.json");
  if (!existsSync(p)) throw new Error(`No config at ${p}. Create it with workspaces: { name: { apiKey } }`);
  return JSON.parse(readFileSync(p, "utf-8"));
}

function pickWorkspace(conf: Config, flag: string | undefined): string {
  if (flag) return flag;
  return conf.defaultWorkspace;
}

function keyOf(conf: Config, ws: string): string {
  const w = conf.workspaces[ws];
  if (!w) throw new Error(`Workspace "${ws}" not in config. Available: ${Object.keys(conf.workspaces).join(", ")}`);
  return w.apiKey;
}

async function gql(apiKey: string, query: string, vars: Record<string, unknown> = {}) {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: apiKey },
    body: JSON.stringify({ query, variables: vars }),
  });
  const json: any = await res.json();
  if (json.errors?.length) throw new Error(json.errors.map((e: any) => e.message).join("; "));
  return json.data;
}

// ---- arg parsing -----------------------------------------------------------

type Args = { pos: string[]; flags: Record<string, string> };
function parseArgs(argv: string[]): Args {
  const pos: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const v = argv[i + 1];
      if (v !== undefined && !v.startsWith("--")) { flags[k] = v; i++; }
      else flags[k] = "true";
    } else pos.push(a);
  }
  return { pos, flags };
}

// ---- resolvers -------------------------------------------------------------

async function resolveTeam(apiKey: string, key: string) {
  const d = await gql(apiKey, `query { teams { nodes { id key name } } }`);
  const t = d.teams.nodes.find((x: any) => x.key.toLowerCase() === key.toLowerCase() || x.name.toLowerCase() === key.toLowerCase());
  if (!t) throw new Error(`Team not found: ${key}. Available: ${d.teams.nodes.map((x: any) => x.key).join(", ")}`);
  return t;
}

async function resolveStates(apiKey: string, teamId: string) {
  const d = await gql(apiKey, `query($id: String!) { team(id: $id) { states(first: 250) { nodes { id name type } } } }`, { id: teamId });
  return d.team.states.nodes;
}

async function resolveUsers(apiKey: string) {
  const d = await gql(apiKey, `query { users(first: 250) { nodes { id email name } } }`);
  return d.users.nodes;
}

async function resolveLabels(apiKey: string, teamId: string) {
  const d = await gql(apiKey, `query($id: String!) { team(id: $id) { labels(first: 250) { nodes { id name } } } }`, { id: teamId });
  return d.team.labels.nodes;
}

async function findProject(apiKey: string, name: string) {
  const d = await gql(apiKey, `query { projects { nodes { id name state description teams { nodes { id key } } } } }`);
  const p = d.projects.nodes.find((x: any) => x.name.toLowerCase() === name.toLowerCase());
  if (!p) throw new Error(`Project not found: ${name}. Available: ${d.projects.nodes.map((x: any) => x.name).join(", ")}`);
  return p;
}

// ---- commands --------------------------------------------------------------

async function cmdMe(apiKey: string, json: boolean) {
  const d = await gql(apiKey, `query { viewer { id name email } organization { id name urlKey } }`);
  if (json) return console.log(JSON.stringify(d, null, 2));
  console.log(`user: ${d.viewer.name} <${d.viewer.email}>`);
  console.log(`org:  ${d.organization.name} (${d.organization.urlKey}) id=${d.organization.id}`);
}

async function cmdList(apiKey: string, flags: Record<string, string>) {
  const teamKey = flags["team"];
  const projName = flags["project"];
  const filter: any = {};
  let label = "all issues";
  if (teamKey) {
    const t = await resolveTeam(apiKey, teamKey);
    filter.team = { id: { eq: t.id } };
    label = `team ${t.key}`;
  }
  if (projName) {
    const p = await findProject(apiKey, projName);
    filter.project = { id: { eq: p.id } };
    label = `project ${p.name}`;
  }
  const d = await gql(apiKey, `query($filter: IssueFilter) { issues(filter: $filter, first: 100) { nodes { identifier title priority state { name } assignee { email name } } } }`, { filter });
  const rows = d.issues.nodes.map((i: any) => ({
    id: i.identifier,
    title: i.title,
    state: i.state?.name,
    priority: i.priority,
    assignee: i.assignee?.email ?? "",
  }));
  if (flags["json"]) return console.log(JSON.stringify(rows, null, 2));
  console.log(`${label} (${rows.length})`);
  for (const r of rows) console.log(`${r.id.padEnd(10)} [${(r.state ?? "").padEnd(10)}] p${r.priority} ${r.assignee.padEnd(22)} ${r.title}`);
}

const ISSUE_QUERY = `query($id: String!) { issue(id: $id) {
  id identifier title description priority estimate createdAt
  state { id name type }
  assignee { id email name }
  parent { id identifier }
  labels { nodes { id name } }
  comments { nodes { id body createdAt user { id email name } } }
  attachments { nodes { id url title } }
  children { nodes { id identifier title } }
} }`;

async function cmdGet(apiKey: string, id: string, flags: Record<string, string>) {
  const d = await gql(apiKey, ISSUE_QUERY, { id });
  const i = d.issue;
  if (flags["json"]) return console.log(JSON.stringify(i, null, 2));
  console.log(`# ${i.identifier}  ${i.title}`);
  console.log(`  state:    ${i.state?.name}  priority: ${i.priority}  estimate: ${i.estimate ?? "-"}`);
  console.log(`  assignee: ${i.assignee?.email ?? "none"}  created: ${i.createdAt}`);
  if (i.parent) console.log(`  parent:   ${i.parent.identifier}`);
  if (i.description) console.log(`\n${i.description}\n`);
  for (const c of i.comments.nodes) console.log(`[${c.user?.email ?? "?"}] ${c.body}`);
}

async function cmdUpdate(apiKey: string, id: string, flags: Record<string, string>) {
  const input: Record<string, unknown> = {};
  const teamId = flags["team"];
  if (!teamId) throw new Error("update needs --team to resolve state/assignee ids");
  let fromState: string | undefined;
  if (flags["state"]) {
    // Read live state first: boards change under you (humans move issues while
    // you work), and the caller wants [old] -> [new] for the audit trail.
    const cur = await gql(apiKey, `query($id: String!) { issue(id: $id) { id identifier state { name } } }`, { id });
    fromState = cur.issue?.state?.name;
    const states = await resolveStates(apiKey, teamId);
    const s = states.find((x: any) => x.name.toLowerCase() === flags["state"]!.toLowerCase());
    if (!s) throw new Error(`State not found: ${flags["state"]}. Available: ${states.map((x: any) => x.name).join(", ")}`);
    input.stateId = s.id;
  }
  if (flags["assignee"]) {
    const users = await resolveUsers(apiKey);
    const u = users.find((x: any) => x.email.toLowerCase() === flags["assignee"]!.toLowerCase());
    if (!u) throw new Error(`User not found: ${flags["assignee"]}`);
    input.assigneeId = u.id;
  }
  if (flags["priority"] !== undefined) {
    const p = parseInt(flags["priority"]!, 10);
    if (isNaN(p) || p < 0 || p > 4) throw new Error("priority must be 0-4");
    input.priority = p;
  }
  if (Object.keys(input).length === 0) throw new Error("nothing to update");
  const d = await gql(apiKey, `mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { id identifier state { name } } } }`, { id, input });
  const out: Record<string, unknown> = { ...d.issueUpdate };
  if (fromState !== undefined && d.issueUpdate?.issue?.state?.name) {
    out.transition = `${fromState} -> ${d.issueUpdate.issue.state.name}`;
  }
  console.log(JSON.stringify(out));
}

async function cmdTransition(apiKey: string, id: string, stateName: string, flags: Record<string, string>) {
  const teamId = flags["team"];
  if (!teamId) throw new Error("transition needs --team to resolve the state id");
  // Read live state first: boards change under you (humans move issues while
  // you work), and the caller wants [old] -> [new] for the audit trail.
  const cur = await gql(apiKey, `query($id: String!) { issue(id: $id) { id identifier state { name } } }`, { id });
  if (!cur.issue) throw new Error(`Issue not found: ${id}`);
  const fromState = cur.issue.state?.name ?? "(none)";
  const states = await resolveStates(apiKey, teamId);
  const s = states.find((x: any) => x.name.toLowerCase() === stateName.toLowerCase());
  if (!s) throw new Error(`State not found: ${stateName}. Available: ${states.map((x: any) => x.name).join(", ")}`);
  const d = await gql(apiKey, `mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { id identifier state { name } } } }`, { id, input: { stateId: s.id } });
  console.log(JSON.stringify({ ...d.issueUpdate, transition: `${fromState} -> ${d.issueUpdate.issue.state.name}` }));
}

async function cmdComment(apiKey: string, id: string, body: string) {
  const d = await gql(apiKey, `mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id } } }`, { input: { issueId: id, body } });
  console.log(JSON.stringify(d.commentCreate));
}

async function cmdCreate(apiKey: string, flags: Record<string, string>) {
  const teamKey = flags["team"];
  const title = flags["title"];
  if (!teamKey || !title) throw new Error("create needs --team and --title");
  const t = await resolveTeam(apiKey, teamKey);
  const input: Record<string, unknown> = { teamId: t.id, title };
  if (flags["description"]) input.description = flags["description"];
  if (flags["project"]) {
    const p = await findProject(apiKey, flags["project"]);
    input.projectId = p.id;
  }
  if (flags["state"]) {
    const states = await resolveStates(apiKey, t.id);
    const s = states.find((x: any) => x.name.toLowerCase() === flags["state"]!.toLowerCase());
    if (!s) throw new Error(`State not found: ${flags["state"]}`);
    input.stateId = s.id;
  }
  if (flags["assignee"]) {
    const users = await resolveUsers(apiKey);
    const u = users.find((x: any) => x.email.toLowerCase() === flags["assignee"]!.toLowerCase());
    if (!u) throw new Error(`User not found: ${flags["assignee"]}`);
    input.assigneeId = u.id;
  }
  if (flags["priority"] !== undefined) {
    const p = parseInt(flags["priority"]!, 10);
    if (isNaN(p) || p < 0 || p > 4) throw new Error("priority must be 0-4");
    input.priority = p;
  }
  if (flags["estimate"] !== undefined) input.estimate = parseFloat(flags["estimate"]!);
  if (flags["parent"]) input.parentId = flags["parent"];
  if (flags["labels"]) {
    const labels = await resolveLabels(apiKey, t.id);
    const names = flags["labels"]!.split(",").map((s: string) => s.trim());
    input.labelIds = names.map((n: string) => labels.find((l: any) => l.name.toLowerCase() === n.toLowerCase())?.id).filter(Boolean);
  }
  const d = await gql(apiKey, `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier } } }`, { input });
  console.log(JSON.stringify(d.issueCreate));
}

// ---- migrate ---------------------------------------------------------------

const IMG_RE = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g;

async function rehostImages(apiKey: string, description: string | null | undefined): Promise<{ text: string | null; rehosted: number }> {
  if (!description) return { text: description, rehosted: 0 };
  const urls = [...description.matchAll(IMG_RE)].map((m) => m[1]);
  let rehosted = 0;
  for (const u of new Set(urls)) {
    try {
      const d = await gql(apiKey, `mutation($url: String!) { imageUploadFromUrl(url: $url) { imageUrl } }`, { url: u });
      const nu = d.imageUploadFromUrl?.imageUrl;
      if (nu) { description = description.split(u).join(nu); rehosted++; }
    } catch { /* leave original url, flagged later */ }
  }
  return { text: description, rehosted };
}

async function migrateWorkspaces(flags: Record<string, string>) {
  const conf = loadConfig();
  const from = flags["from"]; const to = flags["to"];
  const projName = flags["project"];
  if (!from || !to || !projName) throw new Error("migrate needs --from <ws> --to <ws> --project <name>");
  const srcKey = keyOf(conf, from);
  const dstKey = keyOf(conf, to);
  const dry = flags["dry-run"] === "true";

  const srcProj = await findProject(srcKey, projName);
  const srcTeamId = srcProj.teams.nodes[0]?.id;
  const dstTeamKey = flags["team"] ?? "BET";
  const dstTeam = await resolveTeam(dstKey, dstTeamKey);

  const srcStates = await resolveStates(srcKey, srcTeamId);
  const dstStates = await resolveStates(dstKey, dstTeam.id);
  const srcUsers = await resolveUsers(srcKey);
  const dstUsers = await resolveUsers(dstKey);
  const dstLabels = await resolveLabels(dstKey, dstTeam.id);

  // fetch all issues (paginated) incl comments + attachments
  const issues: any[] = [];
  let after: string | null = null;
  do {
    const d = await gql(srcKey, `query($id: String!, $after: String) { project(id: $id) { issues(first: 50, after: $after) {
      nodes { id identifier title description priority estimate createdAt parent { id } state { id name type } assignee { id email name }
        labels { nodes { id name } }
        comments { nodes { id body createdAt user { id email name } } }
        attachments { nodes { id url title } } }
      pageInfo { hasNextPage endCursor } } } }`, { id: srcProj.id, after });
    issues.push(...d.project.issues.nodes);
    after = d.project.issues.pageInfo.endCursor;
  } while (after);

  const usedStates = [...new Set(issues.map((i) => i.state?.name).filter(Boolean))];
  const usedLabels = [...new Set(issues.flatMap((i) => i.labels.nodes.map((l: any) => l.name)))];
  const usedAssignees = [...new Set(issues.map((i) => i.assignee?.email).filter(Boolean))];

  const missingStates = usedStates.filter((n) => !dstStates.some((s: any) => s.name.toLowerCase() === n!.toLowerCase()));
  const missingLabels = usedLabels.filter((n) => !dstLabels.some((l: any) => l.name.toLowerCase() === n.toLowerCase()));
  const missingUsers = usedAssignees.filter((e) => !dstUsers.some((u: any) => u.email.toLowerCase() === e.toLowerCase()));

  const plan = {
    from, to, project: srcProj.name, sourceState: srcProj.state,
    issues: issues.length, comments: issues.reduce((n, i) => n + i.comments.nodes.length, 0),
    attachments: issues.reduce((n, i) => n + i.attachments.nodes.length, 0),
    statesToCreate: missingStates, labelsToCreate: missingLabels, unassignedEmails: missingUsers,
  };
  if (dry) return console.log(JSON.stringify(plan, null, 2));

  // create destination project
  const pd = await gql(dstKey, `mutation($input: ProjectCreateInput!) { projectCreate(input: $input) { success project { id name state } } }`,
    { input: { teamIds: [dstTeam.id], name: srcProj.name, description: srcProj.description, state: srcProj.state } });
  const dstProjId = pd.projectCreate.project.id;
  console.log(`project: ${srcProj.name} -> ${pd.projectCreate.project.name} (${dstProjId})`);

  // create missing states (source type preserved)
  const stateIdMap: Record<string, string> = {};
  for (const n of usedStates) {
    const src = srcStates.find((s: any) => s.name === n);
    const existing = dstStates.find((s: any) => s.name.toLowerCase() === n!.toLowerCase());
    if (existing) { stateIdMap[n!] = existing.id; continue; }
    const cd = await gql(dstKey, `mutation($input: WorkflowStateCreateInput!) { workflowStateCreate(input: $input) { workflowState { id name } } }`,
      { input: { teamId: dstTeam.id, name: n, type: src?.type ?? "unstarted" } });
    stateIdMap[n!] = cd.workflowStateCreate.workflowState.id;
    console.log(`  state created: ${n}`);
  }

  // create missing labels
  const labelIdMap: Record<string, string> = {};
  for (const n of usedLabels) {
    const existing = dstLabels.find((l: any) => l.name.toLowerCase() === n.toLowerCase());
    if (existing) { labelIdMap[n] = existing.id; continue; }
    const cd = await gql(dstKey, `mutation($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { issueLabel { id name } } }`,
      { input: { teamId: dstTeam.id, name: n } });
    labelIdMap[n] = cd.issueLabelCreate.issueLabel.id;
    console.log(`  label created: ${n}`);
  }

  const userMap: Record<string, string> = {};
  for (const u of dstUsers) userMap[u.email.toLowerCase()] = u.id;

  // create issues: parents before children
  const byId = new Map(issues.map((i) => [i.id, i]));
  const created: Record<string, string> = {};
  let pending = [...issues];
  while (pending.length) {
    const batch = pending.filter((i) => !i.parent || created[i.parent.id]);
    if (!batch.length) throw new Error("cycle or missing parent in issue tree");
    for (const i of batch) {
      const input: Record<string, unknown> = {
        teamId: dstTeam.id, title: i.title,
        stateId: i.state ? stateIdMap[i.state.name] : undefined,
        priority: i.priority, estimate: i.estimate,
        projectId: dstProjId, createdAt: i.createdAt,
      };
      if (i.assignee) input.assigneeId = userMap[i.assignee.email.toLowerCase()];
      if (i.parent) input.parentId = created[i.parent.id];
      const labelIds = i.labels.nodes.map((l: any) => labelIdMap[l.name]).filter(Boolean);
      if (labelIds.length) input.labelIds = labelIds;
      if (i.description) {
        const { text, rehosted } = await rehostImages(dstKey, i.description);
        input.description = text;
        if (rehosted) console.log(`  [${i.identifier}] rehosted ${rehosted} image(s)`);
      }
      const cd = await gql(dstKey, `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier } } }`, { input });
      created[i.id] = cd.issueCreate.issue.id;
      console.log(`  ${i.identifier} -> ${cd.issueCreate.issue.identifier}`);
    }
    pending = pending.filter((i) => !created[i.id]);
  }

  // comments (in creation order)
  for (const i of issues) {
    const newId = created[i.id];
    for (const c of i.comments.nodes) {
      await gql(dstKey, `mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id } } }`,
        { input: { issueId: newId, body: c.body, createdAt: c.createdAt } });
    }
  }
  console.log("comments: done");

  // attachments
  for (const i of issues) {
    const newId = created[i.id];
    for (const a of i.attachments.nodes) {
      try {
        const res = await fetch(a.url);
        if (!res.ok) throw new Error(`download failed ${res.status}`);
        const buf = await res.arrayBuffer();
        const fu = await gql(dstKey, `mutation($input: FileUploadInput!) { fileUpload(input: $input) { uploadUrl assetUrl } }`,
          { input: { contentType: res.headers.get("content-type") ?? "application/octet-stream", filename: a.title || "file", size: buf.byteLength } });
        const up = await fetch(fu.fileUpload.uploadUrl, { method: "PUT", body: buf, headers: { "Content-Type": res.headers.get("content-type") ?? "application/octet-stream" } });
        if (!up.ok) throw new Error(`upload failed ${up.status}`);
        await gql(dstKey, `mutation($input: AttachmentCreateInput!) { attachmentCreate(input: $input) { success attachment { id } } }`,
          { input: { issueId: newId, url: fu.fileUpload.assetUrl, title: a.title || "file" } });
      } catch (e: any) {
        console.log(`  ! attachment failed on ${i.identifier}: ${a.title} (${e.message})`);
      }
    }
  }
  console.log("attachments: done");

  const summary = {
    project: srcProj.name, from, to,
    issuesMigrated: issues.length,
    commentsMigrated: issues.reduce((n, i) => n + i.comments.nodes.length, 0),
    attachmentsMigrated: issues.reduce((n, i) => n + i.attachments.nodes.length, 0),
    statesCreated: missingStates, labelsCreated: missingLabels, unassignedEmails: missingUsers,
  };
  console.log(JSON.stringify(summary, null, 2));
}

// ---- main ------------------------------------------------------------------

async function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  const cmd = pos[0];
  if (!cmd) {
    console.log(`usage: lmux <command> [args...]

  me                                auth probe (viewer + org)
  list [--team KEY] [--project NAME] [--workspace W] [--json]
  get <id> [--workspace W] [--json]
  update <id> --team KEY [--state NAME] [--assignee EMAIL] [--priority 0-4] [--workspace W]
  transition <id> <state> --team KEY [--workspace W]
  comment <id> <body> [--workspace W]
  create --team KEY --title "..." [--project NAME --state NAME --assignee EMAIL --priority 0-4 --estimate N --labels a,b --parent ID --description "..." --workspace W]
  migrate --from W --to W --project NAME [--team KEY] [--dry-run]
`);
    process.exit(1);
  }

  const conf = loadConfig();
  const ws = pickWorkspace(conf, flags["workspace"]);
  const apiKey = keyOf(conf, ws);
  const json = flags["json"] === "true";

  try {
    switch (cmd) {
      case "me": return await cmdMe(apiKey, json);
      case "list": return await cmdList(apiKey, flags);
      case "get": return await cmdGet(apiKey, pos[1], flags);
      case "update": return await cmdUpdate(apiKey, pos[1], flags);
      case "transition": return await cmdTransition(apiKey, pos[1], pos[2], flags);
      case "comment": return await cmdComment(apiKey, pos[1], pos.slice(2).join(" "));
      case "create": return await cmdCreate(apiKey, flags);
      case "migrate": return await migrateWorkspaces(flags);
      default: throw new Error(`unknown command: ${cmd}`);
    }
  } catch (e: any) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}

main();
