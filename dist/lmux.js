#!/usr/bin/env node
// @bun

// lmux.ts
import { homedir } from "os";
import { join, dirname, resolve } from "path";
import { readFileSync, existsSync, realpathSync } from "fs";
var API = "https://api.linear.app/graphql";
function globalConfigPath() {
  return join(homedir(), ".lmux", "config.json");
}
function loadJson(p) {
  return JSON.parse(readFileSync(p, "utf-8"));
}
function loadGlobalConfig() {
  const p = globalConfigPath();
  if (!existsSync(p))
    return { config: null, path: p };
  try {
    return { config: loadJson(p), path: p };
  } catch (e) {
    throw new Error(`Malformed global config at ${p}: ${e.message}`);
  }
}
function detectScopeName(cwd) {
  const projectsRoot = join(homedir(), "projects");
  let rel;
  try {
    rel = realpathSync(cwd);
  } catch {
    rel = resolve(cwd);
  }
  if (rel === projectsRoot || !rel.startsWith(projectsRoot + "/"))
    return null;
  const rest = rel.slice(projectsRoot.length + 1);
  const scope = rest.split("/")[0];
  return scope || null;
}
function findAncestorScopedConfig(cwd, globalPath) {
  let dir;
  try {
    dir = realpathSync(cwd);
  } catch {
    dir = resolve(cwd);
  }
  while (true) {
    const candidate = join(dir, ".lmux", "config.json");
    if (candidate !== globalPath && existsSync(candidate)) {
      try {
        const cfg = loadJson(candidate);
        return { config: cfg, path: candidate };
      } catch (e) {
        throw new Error(`Malformed scoped config at ${candidate}: ${e.message}`);
      }
    }
    const parent = dirname(dir);
    if (parent === dir)
      break;
    dir = parent;
  }
  return null;
}
function collectAllWorkspaces(global, fileScoped) {
  const all = {};
  if (global?.workspaces)
    Object.assign(all, global.workspaces);
  if (global?.scopes) {
    for (const sc of Object.values(global.scopes)) {
      if (sc.workspaces)
        Object.assign(all, sc.workspaces);
    }
  }
  if (fileScoped?.workspaces)
    Object.assign(all, fileScoped.workspaces);
  return all;
}
function mergeConfigs(global, scopeFromMap, fileScoped) {
  const scopeStrict = scopeFromMap?.strict === true;
  const fileStrict = fileScoped?.strict === true;
  const strict = scopeStrict || fileStrict;
  let workspaces = {};
  if (strict) {
    if (scopeFromMap?.workspaces)
      Object.assign(workspaces, scopeFromMap.workspaces);
    if (fileScoped?.workspaces)
      Object.assign(workspaces, fileScoped.workspaces);
  } else {
    if (global?.workspaces)
      Object.assign(workspaces, global.workspaces);
    if (scopeFromMap?.workspaces)
      Object.assign(workspaces, scopeFromMap.workspaces);
    if (fileScoped?.workspaces)
      Object.assign(workspaces, fileScoped.workspaces);
  }
  const defaultWorkspace = fileScoped?.defaultWorkspace ?? scopeFromMap?.defaultWorkspace ?? global?.defaultWorkspace ?? "";
  return { defaultWorkspace, workspaces, strict };
}
function loadConfig(cwd = process.cwd()) {
  const { config: global, path: gPath } = loadGlobalConfig();
  const scopeName = detectScopeName(cwd);
  const scopeFromMap = scopeName && global?.scopes?.[scopeName] ? global.scopes[scopeName] : null;
  const ancestor = findAncestorScopedConfig(cwd, gPath);
  const fileScoped = ancestor?.config ?? null;
  const merged = mergeConfigs(global, scopeFromMap, fileScoped);
  const allWorkspaces = collectAllWorkspaces(global, fileScoped);
  if (!merged.defaultWorkspace && Object.keys(merged.workspaces).length === 0) {
    const hint = ancestor?.path ?? gPath;
    throw new Error(`No config at ${hint}. Create it with workspaces: { name: { apiKey } }`);
  }
  if (!merged.defaultWorkspace) {
    if (Object.keys(merged.workspaces).length === 1) {
      merged.defaultWorkspace = Object.keys(merged.workspaces)[0];
    } else {
      throw new Error(`No defaultWorkspace resolved (cwd=${cwd} scope=${scopeName ?? "-"}). Set defaultWorkspace in ${ancestor?.path ?? gPath} or scopes[${scopeName ?? "?"}].`);
    }
  }
  const out = {
    defaultWorkspace: merged.defaultWorkspace,
    workspaces: merged.workspaces,
    scopes: global?.scopes,
    _meta: {
      globalPath: gPath,
      scopedPath: ancestor?.path ?? null,
      scopeName,
      cwd: (() => {
        try {
          return realpathSync(cwd);
        } catch {
          return resolve(cwd);
        }
      })(),
      strict: merged.strict,
      allWorkspaces
    }
  };
  return out;
}
function pickWorkspace(conf, flag) {
  if (flag)
    return flag;
  return conf.defaultWorkspace;
}
function keyOfWithFallback(conf, ws, allowGlobalFallback) {
  const w = conf.workspaces[ws];
  if (w)
    return w.apiKey;
  if (allowGlobalFallback) {
    const gw = conf._meta.allWorkspaces[ws];
    if (gw)
      return gw.apiKey;
  }
  const available = Object.keys(conf.workspaces).join(", ");
  const hint = conf._meta.strict ? ` (strict scope "${conf._meta.scopeName}" \u2014 use --workspace with a workspace from this scope, or run outside the scope for other workspaces)` : "";
  throw new Error(`Workspace "${ws}" not in config${hint}. Available in this scope: ${available}`);
}
async function gql(apiKey, query, vars = {}) {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: apiKey },
    body: JSON.stringify({ query, variables: vars })
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Linear API ${res.status} ${res.statusText}${body ? `: ${body.slice(0, 500)}` : ""}`);
  }
  const json = await res.json();
  if (json.errors?.length)
    throw new Error(json.errors.map((e) => e.message).join("; "));
  return json.data;
}
function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0;i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const v = argv[i + 1];
      if (v !== undefined && !v.startsWith("--")) {
        flags[k] = v;
        i++;
      } else
        flags[k] = "true";
    } else
      pos.push(a);
  }
  return { pos, flags };
}
async function resolveTeam(apiKey, key) {
  const d = await gql(apiKey, `query { teams { nodes { id key name } } }`);
  const t = d.teams.nodes.find((x) => x.key.toLowerCase() === key.toLowerCase() || x.name.toLowerCase() === key.toLowerCase());
  if (!t)
    throw new Error(`Team not found: ${key}. Available: ${d.teams.nodes.map((x) => x.key).join(", ")}`);
  return t;
}
async function resolveStates(apiKey, teamId) {
  const d = await gql(apiKey, `query($id: String!) { team(id: $id) { states(first: 250) { nodes { id name type } } } }`, { id: teamId });
  return d.team.states.nodes;
}
async function resolveUsers(apiKey) {
  const d = await gql(apiKey, `query { users(first: 250) { nodes { id email name } } }`);
  return d.users.nodes;
}
async function resolveLabels(apiKey, teamId) {
  const d = await gql(apiKey, `query($id: String!) { team(id: $id) { labels(first: 250) { nodes { id name } } } }`, { id: teamId });
  return d.team.labels.nodes;
}
async function findProject(apiKey, name) {
  const d = await gql(apiKey, `query { projects { nodes { id name state description teams { nodes { id key } } } } }`);
  const p = d.projects.nodes.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!p)
    throw new Error(`Project not found: ${name}. Available: ${d.projects.nodes.map((x) => x.name).join(", ")}`);
  return p;
}
async function cmdMe(apiKey, json) {
  const d = await gql(apiKey, `query { viewer { id name email } organization { id name urlKey } }`);
  if (json)
    return console.log(JSON.stringify(d, null, 2));
  console.log(`user: ${d.viewer.name} <${d.viewer.email}>`);
  console.log(`org:  ${d.organization.name} (${d.organization.urlKey}) id=${d.organization.id}`);
}
async function cmdList(apiKey, flags) {
  const teamKey = flags["team"];
  const projName = flags["project"];
  const filter = {};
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
  const rows = d.issues.nodes.map((i) => ({
    id: i.identifier,
    title: i.title,
    state: i.state?.name,
    priority: i.priority,
    assignee: i.assignee?.email ?? ""
  }));
  if (flags["json"])
    return console.log(JSON.stringify(rows, null, 2));
  console.log(`${label} (${rows.length})`);
  for (const r of rows)
    console.log(`${r.id.padEnd(10)} [${(r.state ?? "").padEnd(10)}] p${r.priority} ${r.assignee.padEnd(22)} ${r.title}`);
}
var ISSUE_QUERY = `query($id: String!) { issue(id: $id) {
  id identifier title description priority estimate createdAt
  state { id name type }
  assignee { id email name }
  parent { id identifier }
  labels { nodes { id name } }
  comments { nodes { id body createdAt user { id email name } } }
  attachments { nodes { id url title } }
  children { nodes { id identifier title } }
} }`;
async function cmdGet(apiKey, id, flags) {
  const d = await gql(apiKey, ISSUE_QUERY, { id });
  const i = d.issue;
  if (flags["json"])
    return console.log(JSON.stringify(i, null, 2));
  console.log(`# ${i.identifier}  ${i.title}`);
  console.log(`  state:    ${i.state?.name}  priority: ${i.priority}  estimate: ${i.estimate ?? "-"}`);
  console.log(`  assignee: ${i.assignee?.email ?? "none"}  created: ${i.createdAt}`);
  if (i.parent)
    console.log(`  parent:   ${i.parent.identifier}`);
  if (i.description)
    console.log(`
${i.description}
`);
  for (const c of i.comments.nodes)
    console.log(`[${c.user?.email ?? "?"}] ${c.body}`);
}
async function cmdUpdate(apiKey, id, flags) {
  const input = {};
  const teamId = flags["team"];
  if (!teamId)
    throw new Error("update needs --team to resolve state/assignee ids");
  let fromState;
  if (flags["state"]) {
    const cur = await gql(apiKey, `query($id: String!) { issue(id: $id) { id identifier state { name } } }`, { id });
    fromState = cur.issue?.state?.name;
    const states = await resolveStates(apiKey, teamId);
    const s = states.find((x) => x.name.toLowerCase() === flags["state"].toLowerCase());
    if (!s)
      throw new Error(`State not found: ${flags["state"]}. Available: ${states.map((x) => x.name).join(", ")}`);
    input.stateId = s.id;
  }
  if (flags["assignee"]) {
    const users = await resolveUsers(apiKey);
    const u = users.find((x) => x.email.toLowerCase() === flags["assignee"].toLowerCase());
    if (!u)
      throw new Error(`User not found: ${flags["assignee"]}`);
    input.assigneeId = u.id;
  }
  if (flags["priority"] !== undefined) {
    const p = parseInt(flags["priority"], 10);
    if (isNaN(p) || p < 0 || p > 4)
      throw new Error("priority must be 0-4");
    input.priority = p;
  }
  if (Object.keys(input).length === 0)
    throw new Error("nothing to update");
  const d = await gql(apiKey, `mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { id identifier state { name } } } }`, { id, input });
  const out = { ...d.issueUpdate };
  if (fromState !== undefined && d.issueUpdate?.issue?.state?.name) {
    out.transition = `${fromState} -> ${d.issueUpdate.issue.state.name}`;
  }
  console.log(JSON.stringify(out));
}
async function cmdTransition(apiKey, id, stateName, flags) {
  const teamId = flags["team"];
  if (!teamId)
    throw new Error("transition needs --team to resolve the state id");
  const cur = await gql(apiKey, `query($id: String!) { issue(id: $id) { id identifier state { name } } }`, { id });
  if (!cur.issue)
    throw new Error(`Issue not found: ${id}`);
  const fromState = cur.issue.state?.name ?? "(none)";
  const states = await resolveStates(apiKey, teamId);
  const s = states.find((x) => x.name.toLowerCase() === stateName.toLowerCase());
  if (!s)
    throw new Error(`State not found: ${stateName}. Available: ${states.map((x) => x.name).join(", ")}`);
  const d = await gql(apiKey, `mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { id identifier state { name } } } }`, { id, input: { stateId: s.id } });
  console.log(JSON.stringify({ ...d.issueUpdate, transition: `${fromState} -> ${d.issueUpdate.issue.state.name}` }));
}
async function cmdComment(apiKey, id, body) {
  const d = await gql(apiKey, `mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id } } }`, { input: { issueId: id, body } });
  console.log(JSON.stringify(d.commentCreate));
}
async function cmdCreate(apiKey, flags) {
  const teamKey = flags["team"];
  const title = flags["title"];
  if (!teamKey || !title)
    throw new Error("create needs --team and --title");
  const t = await resolveTeam(apiKey, teamKey);
  const input = { teamId: t.id, title };
  if (flags["description"])
    input.description = flags["description"];
  if (flags["project"]) {
    const p = await findProject(apiKey, flags["project"]);
    input.projectId = p.id;
  }
  if (flags["state"]) {
    const states = await resolveStates(apiKey, t.id);
    const s = states.find((x) => x.name.toLowerCase() === flags["state"].toLowerCase());
    if (!s)
      throw new Error(`State not found: ${flags["state"]}`);
    input.stateId = s.id;
  }
  if (flags["assignee"]) {
    const users = await resolveUsers(apiKey);
    const u = users.find((x) => x.email.toLowerCase() === flags["assignee"].toLowerCase());
    if (!u)
      throw new Error(`User not found: ${flags["assignee"]}`);
    input.assigneeId = u.id;
  }
  if (flags["priority"] !== undefined) {
    const p = parseInt(flags["priority"], 10);
    if (isNaN(p) || p < 0 || p > 4)
      throw new Error("priority must be 0-4");
    input.priority = p;
  }
  if (flags["estimate"] !== undefined)
    input.estimate = parseFloat(flags["estimate"]);
  if (flags["parent"])
    input.parentId = flags["parent"];
  if (flags["labels"]) {
    const labels = await resolveLabels(apiKey, t.id);
    const names = flags["labels"].split(",").map((s) => s.trim());
    input.labelIds = names.map((n) => labels.find((l) => l.name.toLowerCase() === n.toLowerCase())?.id).filter(Boolean);
  }
  const d = await gql(apiKey, `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier } } }`, { input });
  console.log(JSON.stringify(d.issueCreate));
}
var IMG_RE = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g;
async function rehostImages(apiKey, description) {
  if (!description)
    return { text: description, rehosted: 0 };
  const urls = [...description.matchAll(IMG_RE)].map((m) => m[1]);
  let rehosted = 0;
  for (const u of new Set(urls)) {
    try {
      const d = await gql(apiKey, `mutation($url: String!) { imageUploadFromUrl(url: $url) { imageUrl } }`, { url: u });
      const nu = d.imageUploadFromUrl?.imageUrl;
      if (nu) {
        description = description.split(u).join(nu);
        rehosted++;
      }
    } catch {}
  }
  return { text: description, rehosted };
}
async function migrateWorkspaces(flags) {
  const conf = loadConfig(process.cwd());
  const from = flags["from"];
  const to = flags["to"];
  const projName = flags["project"];
  const dstTeamKey = flags["team"];
  if (!from || !to || !projName)
    throw new Error("migrate needs --from <ws> --to <ws> --project <name>");
  if (!dstTeamKey)
    throw new Error("migrate needs --team <KEY> (target team key, e.g. LND)");
  const srcKey = keyOfWithFallback(conf, from, true);
  const dstKey = keyOfWithFallback(conf, to, true);
  const dry = flags["dry-run"] === "true";
  const srcProj = await findProject(srcKey, projName);
  const srcTeamId = srcProj.teams.nodes[0]?.id;
  const dstTeam = await resolveTeam(dstKey, dstTeamKey);
  const srcStates = await resolveStates(srcKey, srcTeamId);
  const dstStates = await resolveStates(dstKey, dstTeam.id);
  const srcUsers = await resolveUsers(srcKey);
  const dstUsers = await resolveUsers(dstKey);
  const dstLabels = await resolveLabels(dstKey, dstTeam.id);
  const issues = [];
  let after = null;
  let hasNextPage = true;
  do {
    const d = await gql(srcKey, `query($id: String!, $after: String) { project(id: $id) { issues(first: 50, after: $after) {
      nodes { id identifier title description priority estimate createdAt parent { id } state { id name type } assignee { id email name }
        labels { nodes { id name } }
        comments { nodes { id body createdAt user { id email name } } }
        attachments { nodes { id url title } } }
      pageInfo { hasNextPage endCursor } } } }`, { id: srcProj.id, after });
    issues.push(...d.project.issues.nodes);
    after = d.project.issues.pageInfo.endCursor;
    hasNextPage = d.project.issues.pageInfo.hasNextPage;
  } while (hasNextPage);
  const usedStates = [...new Set(issues.map((i) => i.state?.name).filter(Boolean))];
  const usedLabels = [...new Set(issues.flatMap((i) => i.labels.nodes.map((l) => l.name)))];
  const usedAssignees = [...new Set(issues.map((i) => i.assignee?.email).filter(Boolean))];
  const missingStates = usedStates.filter((n) => !dstStates.some((s) => s.name.toLowerCase() === n.toLowerCase()));
  const missingLabels = usedLabels.filter((n) => !dstLabels.some((l) => l.name.toLowerCase() === n.toLowerCase()));
  const missingUsers = usedAssignees.filter((e) => !dstUsers.some((u) => u.email.toLowerCase() === e.toLowerCase()));
  const plan = {
    from,
    to,
    project: srcProj.name,
    sourceState: srcProj.state,
    issues: issues.length,
    comments: issues.reduce((n, i) => n + i.comments.nodes.length, 0),
    attachments: issues.reduce((n, i) => n + i.attachments.nodes.length, 0),
    statesToCreate: missingStates,
    labelsToCreate: missingLabels,
    unassignedEmails: missingUsers
  };
  if (dry)
    return console.log(JSON.stringify(plan, null, 2));
  const pd = await gql(dstKey, `mutation($input: ProjectCreateInput!) { projectCreate(input: $input) { success project { id name state } } }`, { input: { teamIds: [dstTeam.id], name: srcProj.name, description: srcProj.description, state: srcProj.state } });
  const dstProjId = pd.projectCreate.project.id;
  console.log(`project: ${srcProj.name} -> ${pd.projectCreate.project.name} (${dstProjId})`);
  const stateIdMap = {};
  for (const n of usedStates) {
    const src = srcStates.find((s) => s.name === n);
    const existing = dstStates.find((s) => s.name.toLowerCase() === n.toLowerCase());
    if (existing) {
      stateIdMap[n] = existing.id;
      continue;
    }
    const cd = await gql(dstKey, `mutation($input: WorkflowStateCreateInput!) { workflowStateCreate(input: $input) { workflowState { id name } } }`, { input: { teamId: dstTeam.id, name: n, type: src?.type ?? "unstarted" } });
    stateIdMap[n] = cd.workflowStateCreate.workflowState.id;
    console.log(`  state created: ${n}`);
  }
  const labelIdMap = {};
  for (const n of usedLabels) {
    const existing = dstLabels.find((l) => l.name.toLowerCase() === n.toLowerCase());
    if (existing) {
      labelIdMap[n] = existing.id;
      continue;
    }
    const cd = await gql(dstKey, `mutation($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { issueLabel { id name } } }`, { input: { teamId: dstTeam.id, name: n } });
    labelIdMap[n] = cd.issueLabelCreate.issueLabel.id;
    console.log(`  label created: ${n}`);
  }
  const userMap = {};
  for (const u of dstUsers)
    userMap[u.email.toLowerCase()] = u.id;
  const byId = new Map(issues.map((i) => [i.id, i]));
  const created = {};
  let pending = [...issues];
  while (pending.length) {
    const batch = pending.filter((i) => !i.parent || created[i.parent.id]);
    if (!batch.length)
      throw new Error("cycle or missing parent in issue tree");
    for (const i of batch) {
      const input = {
        teamId: dstTeam.id,
        title: i.title,
        stateId: i.state ? stateIdMap[i.state.name] : undefined,
        priority: i.priority,
        estimate: i.estimate,
        projectId: dstProjId,
        createdAt: i.createdAt
      };
      if (i.assignee)
        input.assigneeId = userMap[i.assignee.email.toLowerCase()];
      if (i.parent)
        input.parentId = created[i.parent.id];
      const labelIds = i.labels.nodes.map((l) => labelIdMap[l.name]).filter(Boolean);
      if (labelIds.length)
        input.labelIds = labelIds;
      if (i.description) {
        const { text, rehosted } = await rehostImages(dstKey, i.description);
        input.description = text;
        if (rehosted)
          console.log(`  [${i.identifier}] rehosted ${rehosted} image(s)`);
      }
      const cd = await gql(dstKey, `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier } } }`, { input });
      created[i.id] = cd.issueCreate.issue.id;
      console.log(`  ${i.identifier} -> ${cd.issueCreate.issue.identifier}`);
    }
    pending = pending.filter((i) => !created[i.id]);
  }
  for (const i of issues) {
    const newId = created[i.id];
    for (const c of i.comments.nodes) {
      await gql(dstKey, `mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id } } }`, { input: { issueId: newId, body: c.body, createdAt: c.createdAt } });
    }
  }
  console.log("comments: done");
  for (const i of issues) {
    const newId = created[i.id];
    for (const a of i.attachments.nodes) {
      try {
        const res = await fetch(a.url);
        if (!res.ok)
          throw new Error(`download failed ${res.status}`);
        const buf = await res.arrayBuffer();
        const fu = await gql(dstKey, `mutation($input: FileUploadInput!) { fileUpload(input: $input) { uploadUrl assetUrl } }`, { input: { contentType: res.headers.get("content-type") ?? "application/octet-stream", filename: a.title || "file", size: buf.byteLength } });
        const up = await fetch(fu.fileUpload.uploadUrl, { method: "PUT", body: buf, headers: { "Content-Type": res.headers.get("content-type") ?? "application/octet-stream" } });
        if (!up.ok)
          throw new Error(`upload failed ${up.status}`);
        await gql(dstKey, `mutation($input: AttachmentCreateInput!) { attachmentCreate(input: $input) { success attachment { id } } }`, { input: { issueId: newId, url: fu.fileUpload.assetUrl, title: a.title || "file" } });
      } catch (e) {
        console.log(`  ! attachment failed on ${i.identifier}: ${a.title} (${e.message})`);
      }
    }
  }
  console.log("attachments: done");
  const summary = {
    project: srcProj.name,
    from,
    to,
    issuesMigrated: issues.length,
    commentsMigrated: issues.reduce((n, i) => n + i.comments.nodes.length, 0),
    attachmentsMigrated: issues.reduce((n, i) => n + i.attachments.nodes.length, 0),
    statesCreated: missingStates,
    labelsCreated: missingLabels,
    unassignedEmails: missingUsers
  };
  console.log(JSON.stringify(summary, null, 2));
}
async function cmdScope(conf, flags) {
  const ws = pickWorkspace(conf, flags["workspace"]);
  const info = {
    cwd: conf._meta.cwd,
    scope: conf._meta.scopeName,
    globalPath: conf._meta.globalPath,
    scopedPath: conf._meta.scopedPath,
    defaultWorkspace: conf.defaultWorkspace,
    resolvedWorkspace: ws,
    workspaces: Object.keys(conf.workspaces),
    allWorkspaces: Object.keys(conf._meta.allWorkspaces),
    strict: conf._meta.strict,
    scopes: conf.scopes ? Object.keys(conf.scopes) : []
  };
  if (flags["json"] === "true")
    return console.log(JSON.stringify(info, null, 2));
  console.log(`cwd:       ${info.cwd}`);
  console.log(`scope:     ${info.scope ?? "(none)"}${info.strict ? " (strict)" : ""}`);
  console.log(`global:    ${info.globalPath}${existsSync(info.globalPath) ? "" : " (missing)"}`);
  console.log(`scoped:    ${info.scopedPath ?? "(none)"}`);
  console.log(`default:   ${info.defaultWorkspace}`);
  console.log(`resolved:  ${info.resolvedWorkspace} ${flags["workspace"] ? "(via --workspace)" : info.scopedPath ? `(via ${info.scopedPath})` : info.scope && conf.scopes?.[info.scope] ? `(via scopes[${info.scope}])` : "(via global)"}`);
  console.log(`workspaces: ${info.workspaces.join(", ") || "(none)"}${info.strict ? " [strict \u2014 only these visible in this scope]" : ""}`);
  if (info.strict)
    console.log(`all:        ${info.allWorkspaces.join(", ")} (available via --workspace override)`);
  if (info.scopes.length)
    console.log(`scopes:     ${info.scopes.join(", ")}`);
}
async function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  const cmd = pos[0];
  if (!cmd) {
    console.log(`usage: lmux <command> [args...]

  me                                auth probe (viewer + org)
  scope [--workspace W] [--json]     show resolved scope/workspace/config
  list [--team KEY] [--project NAME] [--workspace W] [--json]
  get <id> [--workspace W] [--json]
  update <id> --team KEY [--state NAME] [--assignee EMAIL] [--priority 0-4] [--workspace W]
  transition <id> <state> --team KEY [--workspace W]
  comment <id> <body> [--workspace W]
  create --team KEY --title "..." [--project NAME --state NAME --assignee EMAIL --priority 0-4 --estimate N --labels a,b --parent ID --description "..." --workspace W]
  migrate --from W --to W --project NAME --team KEY [--dry-run]
`);
    process.exit(1);
  }
  if (cmd === "migrate") {
    try {
      return await migrateWorkspaces(flags);
    } catch (e) {
      console.error(`error: ${e.message}`);
      process.exit(1);
    }
  }
  if (cmd === "scope" || cmd === "config") {
    try {
      const conf2 = loadConfig(process.cwd());
      return await cmdScope(conf2, flags);
    } catch (e) {
      console.error(`error: ${e.message}`);
      process.exit(1);
    }
  }
  const conf = loadConfig(process.cwd());
  const ws = pickWorkspace(conf, flags["workspace"]);
  const explicitWs = flags["workspace"] !== undefined;
  const apiKey = keyOfWithFallback(conf, ws, explicitWs);
  const json = flags["json"] === "true";
  try {
    switch (cmd) {
      case "me":
        return await cmdMe(apiKey, json);
      case "list":
        return await cmdList(apiKey, flags);
      case "get":
        return await cmdGet(apiKey, pos[1], flags);
      case "update":
        return await cmdUpdate(apiKey, pos[1], flags);
      case "transition":
        return await cmdTransition(apiKey, pos[1], pos[2], flags);
      case "comment":
        return await cmdComment(apiKey, pos[1], pos.slice(2).join(" "));
      case "create":
        return await cmdCreate(apiKey, flags);
      default:
        throw new Error(`unknown command: ${cmd}`);
    }
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}
main();
