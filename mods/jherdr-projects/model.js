// Pure data model: no host calls, subprocesses, or UI state mutation.
export const STATE_KEY = "jherdr.projects.v1";
export function activeZedFolder(spaces, panes, machines) {
  const space = spaces.find(s => s.active);
  if (!space || (space.machine && !machines.some(m => m.name === space.machine && m.layout === "ready"))) return null;
  const tab = space.tabs.find(t => t.active);
  const candidates = tab ? panes.filter(p => p.tab === tab.id && p.cwd) : [];
  const folder = candidates.find(p => p.focused)?.cwd || candidates[0]?.cwd || space.folder;
  return folder ? { folder, machine: space.machine ?? null } : null;
}
export function zedTarget(folder, machine) {
  if (!folder || !/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(folder)) throw new Error("需要项目的绝对路径");
  if (!machine) return folder;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(machine)) throw new Error("远程机器需要有效的 SSH Host 别名");
  let path = folder;
  if (/^[A-Za-z]:[\\/]/.test(path)) path = "/" + path.replaceAll("\\", "/");
  else if (path.startsWith("\\\\")) path = path.replaceAll("\\", "/");
  return `ssh://${machine}${path.split("/").map(encodeURIComponent).join("/")}`;
}
export const PROJECT_SORTS = { manual: "手动排序", asc: "名称 A → Z", desc: "名称 Z → A" };
// Only retain the public owner name. Remote URLs may include private paths and credentials.
export function githubOwner(remotes) {
  let other = null;
  for (const line of remotes.split(/\r?\n/)) {
    const fetch = /^(\S+)\s+(.+?)\s+\(fetch\)$/.exec(line);
    if (!fetch) continue;
    const url = fetch[2];
    const match = /^(?:(?:https?|ssh|git):\/\/(?:[^\s/@]+@)?github\.com(?::\d+)?\/|(?:[\w.-]+@)?github\.com:)([a-z\d][a-z\d-]{0,38})\/[\w.-]+\/?$/i.exec(url);
    if (match && fetch[1] === "origin") return match[1].toLowerCase();
    if (match && !other) other = match[1].toLowerCase();
  }
  return other;
}

export function orderedProjects({ projects, sort }) {
  return [...projects].sort((a, b) => {
    const pins = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pins || sort === "manual") return pins;
    return (sort === "desc" ? -1 : 1) * a.name.localeCompare(b.name);
  });
}
export const LABELS = { working: "运行中", blocked: "需要你", done: "已完成", idle: "空闲", unknown: "状态未知", offline: "离线" };
const BLOCKED_LABELS = new Map([["question", "等待回复"], ["permission", "等待确认"], ["auth", "等待登录"], ["error", "出错"]]);
export function statusLabel(worker) {
  return (worker.status === "blocked" && BLOCKED_LABELS.get(worker.reason)) || LABELS[worker.status] || LABELS.unknown;
}

export const basename = (path) => String(path ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
export const normalize = (path) => {
  const value = String(path ?? "");
  return (/^[A-Za-z]:[\\/]|^\\\\/.test(value) ? value.replace(/\\/g, "/") : value).replace(/\/+$/, "") || "/";
};
export const contains = (root, path) => Boolean(root && path) && (normalize(root) === normalize(path) || normalize(path).startsWith(normalize(root) + (normalize(root) === "/" ? "" : "/")));
export const machineOf = (address) => address?.includes("/") ? address.slice(0, address.indexOf("/")) : null;
export const projectId = (machine, commonDir) => JSON.stringify([machine ?? null, normalize(commonDir)]);
export const worktreeId = (project, path) => JSON.stringify([project.id, normalize(path)]);

// Show only as much of the parent directory as is needed to tell equal names apart.
function qualifyProjects(projects) {
  const groups = new Map();
  for (const p of projects) {
    const key = JSON.stringify([p.machine, p.name]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const parents = group.map(p => normalize(p.root).split("/").slice(0, -1));
    parents.forEach((parts, index) => {
      let length = 1;
      while (length < parts.length && parents.some((other, i) =>
        i !== index && other.slice(-length).join("/") === parts.slice(-length).join("/"))) length++;
      group[index].qualifier = parts.slice(-length).join("/") || "/";
    });
  }
}

export function stateOf(raw) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const unique = new Set();
  return {
    version: 1,
    sort: Object.hasOwn(PROJECT_SORTS, source.sort) ? source.sort : "manual",
    activeOnly: Boolean(source.activeOnly || source.attention),
    attention: Boolean(source.attention),
    hideEmpty: Boolean(source.hideEmpty),
    projects: (Array.isArray(source.projects) ? source.projects : []).filter(p => {
      if (!p || typeof p.id !== "string" || typeof p.root !== "string" || typeof p.commonDir !== "string" || unique.has(p.id)) return false;
      unique.add(p.id);
      return true;
    }),
    hidden: Array.isArray(source.hidden) ? source.hidden.filter(x => typeof x === "string") : [],
    folded: source.folded && typeof source.folded === "object" && !Array.isArray(source.folded) ? { ...source.folded } : {},
  };
}

export function registerProject(raw, project, explicit = false) {
  const state = stateOf(raw);
  if (state.hidden.includes(project.id) && !explicit) return state;
  if (explicit) state.hidden = state.hidden.filter(id => id !== project.id);
  const old = state.projects.find(p => p.id === project.id);
  state.projects = old
    ? state.projects.map(p => p.id === project.id ? { ...p, ...project, name: p.name || project.name } : p)
    : [...state.projects, project];
  return state;
}

export function moveProject(raw, id, delta) {
  const state = stateOf(raw);
  const from = state.projects.findIndex(p => p.id === id);
  if (from < 0 || state.sort !== "manual") return state;
  const project = state.projects[from];
  const group = state.projects.filter(p => Boolean(p.pinned) === Boolean(project.pinned));
  const neighbor = group[group.indexOf(project) + delta];
  if (neighbor) {
    const to = state.projects.indexOf(neighbor);
    [state.projects[from], state.projects[to]] = [neighbor, project];
  }
  return state;
}

export function dropProject(raw, sourceId, targetId, after) {
  const projects = orderedProjects(raw);
  const from = projects.findIndex(p => p.id === sourceId);
  const to = projects.findIndex(p => p.id === targetId);
  if (from < 0 || to < 0 || from === to || Boolean(projects[from].pinned) !== Boolean(projects[to].pinned)) return raw;
  const insertion = to + Number(after) - Number(from < to);
  if (from === insertion) return raw;
  const [source] = projects.splice(from, 1);
  projects.splice(insertion, 0, source);
  return { ...raw, projects, sort: "manual" };
}

export function forgetProject(raw, id) {
  const state = stateOf(raw);
  return { ...state, projects: state.projects.filter(p => p.id !== id), hidden: [...new Set([...state.hidden, id])] };
}

// --porcelain -z is essential: paths/reasons may contain spaces, quotes or newlines.
export function parseWorktrees(text) {
  const records = []; let current = null;
  for (const token of text.split("\0")) {
    if (!token) { if (current) records.push(current); current = null; continue; }
    const split = token.indexOf(" ");
    const key = split < 0 ? token : token.slice(0, split), value = split < 0 ? "" : token.slice(split + 1);
    if (key === "worktree") { if (current) records.push(current); current = { path: value, branch: null }; }
    else if (current && key === "branch") current.branch = value.replace(/^refs\/heads\//, "");
    else if (current && key === "HEAD") current.head = value;
    else if (current && ["bare", "detached", "locked", "prunable"].includes(key)) current[key] = value || true;
  }
  if (current) records.push(current);
  return records.filter(w => !w.bare).map(w => ({ ...w, main: w === records[0], name: w.branch || (w.detached ? `detached · ${(w.head || "").slice(0, 7)}` : basename(w.path)) }));
}

export async function readRepository(execute, folder, machine = null, knownCommonDir = null) {
  const options = { on: machine, timeout: 10000 };
  let commonDir = knownCommonDir;
  if (!commonDir) {
    const common = await execute("git", ["-C", folder, "rev-parse", "--path-format=absolute", "--git-common-dir"], options);
    if (common.code !== 0) throw new Error(common.stderr.trim() || "不是 Git 仓库，或目录不可访问");
    commonDir = common.stdout.replace(/\r?\n$/, "");
  }
  const list = await execute("git", ["--git-dir", commonDir, "worktree", "list", "--porcelain", "-z"], options);
  if (list.code !== 0) throw new Error(list.stderr.trim() || "无法读取工作树");
  const worktrees = parseWorktrees(list.stdout);
  if (!worktrees.length) throw new Error("该仓库尚无可用的工作目录");
  const root = worktrees[0].path;
  const metadata = {};
  try {
    const remotes = await execute("git", ["-C", root, "remote", "-v"], options);
    if (remotes.code === 0) metadata.githubOwner = githubOwner(remotes.stdout);
  } catch { /* Optional metadata: a failed lookup must not hide a working checkout. */ }
  return { project: { id: projectId(machine, commonDir), machine, root, commonDir, name: basename(root), ...metadata }, worktrees };
}

// Only use names the host supplies. A shell path or a status glyph adds no task context.
export function taskName(title, program, address, cwd) {
  let text = (title || "").replace(/[\r\n\t]+/g, " ").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}~\/\\]+/u, "").replace(/^\[ [!.] \] /, "").trim();
  if (!text || /^(?:[~\/\\]|[a-z]:[\\/])|@/i.test(text)) return null;
  const suffix = " | " + basename(cwd);
  if (cwd && text.endsWith(suffix)) text = text.slice(0, -suffix.length).trim();
  const generic = [address, program?.name, program?.key, "OpenAI Codex", "Claude Code", "Terminal"];
  return generic.some(s => s?.toLowerCase() === text.toLowerCase()) ? null : text;
}

export function snapshotWorkers(snapshot) {
  const panes = new Map(snapshot.panes.filter(p => p.terminal).map(p => [p.terminal, p]));
  const agents = new Map(snapshot.agents.map(a => [a.address, a]));
  const raw = new Map(snapshot.terminals.filter(t => t.state === "live").map(t => [t.address, t]));
  for (const a of snapshot.agents) if (!raw.has(a.address)) raw.set(a.address, { ...a, state: "live" });
  const result = [];
  for (const [address, terminal] of raw) {
    const pane = panes.get(address), agent = agents.get(address), program = agent?.program || pane?.program || terminal.program;
    // Herdr can identify Claude Code by its program key before it reports any agent status.
    if (!terminal.parent && !agent && !program?.agent && program?.key !== "claude" && !terminal.status) continue;
    const parent = raw.get(terminal.parent);
    // Some CLI sessions only publish their startup cwd; the live pane is more accurate.
    const sameHostParent = parent && machineOf(parent.address) === machineOf(address) ? parent : null;
    const cwd = pane?.cwd || terminal.foreground?.cwd || terminal.cwd ||
      panes.get(sameHostParent?.address)?.cwd || sameHostParent?.foreground?.cwd || sameHostParent?.cwd;
    const reported = agent?.status || pane?.status || terminal.status;
    const status = reported === "error" ? "blocked" : LABELS[reported] ? reported : "unknown";
    const reason = reported === "error" || terminal.status === "error" ? "error" : terminal.report?.kind;
    const title = pane?.title || agent?.title || terminal.title || "";
    const name = pane?.name || agent?.pane_name || terminal.labels?.["jherdr.name"] ||
      (terminal.parent && terminal.name) || taskName(title, program, address, cwd) ||
      taskName(terminal.report?.title, program, address, cwd) || program?.name || agent?.app || terminal.name || terminal.agent || address;
    result.push({ address, machine: machineOf(address), cwd, status, name, title, reason,
      dispatchName: terminal.parent ? terminal.name : null, tab: pane?.tab || agent?.tab,
      program, parent: terminal.parent, pane: pane?.pane || agent?.pane,
      active: (snapshot.focused?.shown || snapshot.focused?.terminal) === address,
    });
  }
  return result;
}

// A worker has one owning checkout for counts and a separate dispatch link for navigation.
function placeWorkers(workers, destinations) {
  const byAddress = new Map(workers.map(w => [w.address, w]));
  const owners = new Map(), childrenByParent = new Map();
  function place(worker) {
    if (owners.has(worker.address)) return owners.get(worker.address);
    owners.set(worker.address, null); // Break a malformed parent cycle.
    const parent = byAddress.get(worker.parent);
    const parentOwner = parent && place(parent);
    const own = destinations.find(({ p, w }) => p.machine === worker.machine && contains(w.path, worker.cwd));
    const owner = own || (parent?.machine === worker.machine && parentOwner);
    if (!owner) return null;
    owners.set(worker.address, owner);
    if (owner.p.offline) worker.status = "offline";
    worker.worktreeId = owner.w.id;
    worker.nested = owner === parentOwner;
    owner.w.workers.push(worker);
    if (parentOwner) {
      if (!childrenByParent.has(parent.address)) childrenByParent.set(parent.address, []);
      childrenByParent.get(parent.address).push(worker);
    }
    return owner;
  }
  for (const worker of workers) place(worker);
  return childrenByParent;
}

export function buildTree(projects, cache, snapshot) {
  const workers = snapshotWorkers(snapshot), trees = projects.map(project => {
    const record = cache[project.id];
    const machine = snapshot.machines.find(m => (m.name ?? null) === (project.machine ?? null));
    const offline = machine?.layout === "unavailable" || (project.machine != null && !machine);
    return { ...project, error: record?.error || null, loading: !record, offline,
      worktrees: (record?.worktrees || []).map(w => ({ ...w, id: worktreeId(project, w.path), workers: [], spaces: [] })) };
  });
  qualifyProjects(trees);
  // Longest matching checkout wins: nested repositories must not steal each other's agents.
  const destinations = trees.flatMap(p => p.worktrees.map(w => ({ p, w }))).sort((a, b) => normalize(b.w.path).length - normalize(a.w.path).length);
  const childrenByParent = placeWorkers(workers, destinations);
  const linkedSpaces = new Set();
  for (const space of snapshot.spaces) {
    const tabs = new Map((space.tabs || []).map(tab => [tab.id, tab]));
    const ownPanes = snapshot.panes.filter(pane => tabs.has(pane.tab) && pane.cwd);
    const locations = ownPanes.length ? ownPanes.map(pane => ({ path: pane.cwd, tab: tabs.get(pane.tab) })) : [{ path: space.folder }];
    for (const location of locations) {
      const found = destinations.find(({ p, w }) => (p.machine ?? null) === (space.machine ?? null) && contains(w.path, location.path));
      if (found) {
        const active = space.active && (!location.tab || location.tab.active) &&
          (!snapshot.focused?.cwd || contains(found.w.path, snapshot.focused.cwd));
        const old = found.w.spaces.find(s => s.id === space.id);
        if (old && active) { old.active = true; old.tabId = location.tab?.id; }
        else if (old) continue;
        else found.w.spaces.push({ ...space, active, tabId: location.tab?.id });
        linkedSpaces.add(space.id);
      }
    }
  }
  for (const project of trees) {
    project.counts = { working: 0, blocked: 0, done: 0 };
    for (const w of project.worktrees) {
      w.active = w.spaces.some(s => s.active) || w.workers.some(a => a.active);
      for (const a of w.workers) if (a.status in project.counts) project.counts[a.status]++;
    }
    project.active = project.worktrees.some(w => w.active);
  }
  const otherSpaces = snapshot.spaces.filter(s => !linkedSpaces.has(s.id));
  const loose = workers.filter(w => !w.worktreeId && w.tab && (!w.machine ||
    snapshot.machines.some(m => m.name === w.machine && m.layout === "ready")));
  const looseTabs = new Set(loose.map(w => w.tab));
  const availableSpaces = otherSpaces.filter(s => !s.machine ||
    snapshot.machines.some(m => m.name === s.machine && m.layout === "ready"));
  // A space summary is only a fallback when the host did not supply individual agents.
  const aggregate = availableSpaces.filter(s => s.status && !s.tabs?.some(tab => looseTabs.has(tab.id)));
  return { projects: trees, otherSpaces, availableSpaces, childrenByParent, loose, aggregate };
}

function activeItems(tree) {
  const items = [];
  for (const project of tree.projects) {
    if (project.offline) continue;
    for (const w of project.worktrees) items.push(...w.workers.filter(worker => worker.status !== "offline"));
  }
  items.push(...tree.loose);
  for (const space of tree.aggregate) items.push({ space: space.id, status: space.status, active: space.active });
  return items;
}

export function activeSummary(tree) {
  const items = activeItems(tree);
  return { total: items.length, working: items.filter(a => a.status === "working").length,
    blocked: items.filter(a => a.status === "blocked").length };
}

export function visibleOtherSpaces(otherSpaces, query = "", activeOnly = false) {
  const q = query.trim().toLowerCase();
  return otherSpaces.filter(space =>
    (!activeOnly || Boolean(space.status)) &&
    (!q || `${space.name} ${space.folder}`.toLowerCase().includes(q))
  );
}

export function flattenTree(tree, folded = {}, query = "", activeOnly = false, expandedWorkers = new Set(), { attention = false, hideEmpty = false } = {}) {
  const rows = [], q = query.trim().toLowerCase();
  const match = (...s) => !q || s.filter(Boolean).join(" ").toLowerCase().includes(q);
  for (const project of tree.projects) {
    if ((activeOnly || attention) && project.offline) continue;
    const full = match(project.name, project.root, project.machine);
    const children = [];
    for (const worktree of project.worktrees) {
      if (hideEmpty && !q && !worktree.main && !worktree.active && !worktree.workers.length) continue;
      const liveWorkers = attention ? worktree.workers.filter(needsAttention) : activeOnly ? worktree.workers.filter(w => w.status !== "offline") : worktree.workers;
      if ((activeOnly || attention) && !liveWorkers.length) continue;
      const branchMatch = match(worktree.name, worktree.path);
      const workers = [];
      function appendWorker(worker, depth, parentKey, showAll) {
        // A child in its own checkout also gets a shortcut under the dispatching agent.
        const shortcut = worker.worktreeId !== worktree.id;
        const key = shortcut ? `child:${worker.parent}:${worker.address}` : worker.address;
        const tasks = shortcut || attention ? [] : tree.childrenByParent.get(worker.address) || [];
        const direct = match(worker.name, worker.dispatchName, worker.program?.name, worker.title, worker.address, LABELS[worker.status], statusLabel(worker), needsAttention(worker) && "需要我");
        const expanded = tasks.length > 0 && (Boolean(q) || expandedWorkers.has(worker.address));
        const index = workers.length;
        workers.push({ kind: "worker", key, project, worktree, worker, depth, direct, parentKey, expanded,
          taskCount: tasks.length, workingCount: tasks.filter(t => t.status === "working").length });
        if (expanded) for (const task of tasks) appendWorker(task, depth + 1, key, showAll || direct);
        if (!showAll && !direct && workers.length === index + 1) workers.pop();
      }
      for (const worker of liveWorkers) if (attention || !worker.nested) appendWorker(worker, 2, worktree.id, full || branchMatch);
      if (!full && !branchMatch && !workers.length) continue;
      children.push({ kind: "worktree", key: worktree.id, project, worktree, depth: 1, direct: branchMatch });
      if (q || !folded[worktree.id]) children.push(...workers);
    }
    if ((activeOnly || attention) ? !children.length : (!full && !children.length)) continue;
    rows.push({ kind: "project", key: project.id, project, depth: 0, direct: full });
    if (q || !folded[project.id]) rows.push(...children);
  }
  return rows;
}

export function firstSearchHit(rows, query) {
  const term = query.trim().toLowerCase();
  if (term) {
    const exact = rows.find(row => {
      if (!row.direct) return false;
      const item = row[row.kind];
      return [item.name, item.address].some(value => value?.toLowerCase() === term);
    });
    if (exact) return exact;
  }
  return rows.find(row => row.direct);
}

export const needsAttention = item => item.status === "blocked" || item.status === "done";

export function pendingItems(tree) {
  const pending = activeItems(tree).filter(needsAttention);
  // Keep the project tree stable. Only the jump command prioritizes unanswered questions.
  return pending.sort((a, b) => Number(b.status === "blocked") - Number(a.status === "blocked"));
}

// A viewed "done" disappears before the next jump. Keep the remaining order
// so a blocked task cannot send the user back to the start on each keystroke.
export function nextPendingItem(items, previous, current) {
  const key = item => item.address || "space:" + item.space;
  const index = items.findIndex(item => item.active);
  let next = items[0];
  if (index >= 0) next = items[(index + 1) % items.length];
  else if (current && previous?.address === current) next = items.find(item => key(item) === previous.following) || next;
  if (!next) return null;
  const following = items[(items.indexOf(next) + 1) % items.length];
  return { item: next, cursor: { address: next.address, following: key(following) } };
}

export function rememberFocus(recent, snap) {
  const address = snap.focused?.shown || snap.focused?.terminal;
  if (!address || address === recent[0]) return recent;
  return [address, ...recent.filter(a => a !== address)].slice(0, 100);
}

export function lastWorker(worktree, recent) {
  if (!worktree.workers?.length) return null;
  for (const address of recent || []) {
    const found = worktree.workers.find(w => w.address === address && w.pane && w.status !== "offline");
    if (found) return found;
  }
  return null;
}

// Only send compact navigation targets into the picker, never the terminal snapshot.
export function switchTargets(tree, snap, recent) {
  const rows = [], listed = new Set();
  const add = (kind, name, context, target, extra = []) => {
    const index = target.address ? recent.indexOf(target.address) : -1;
    rows.push({ kind, name, context, ...target, rank: index < 0 ? Infinity : index,
      search: [name, context, ...extra].filter(Boolean).join(" ").toLowerCase() });
  };
  const addWorker = (worker, context) => {
    listed.add(worker.address);
    add("worker", worker.name, context, { address: worker.address, status: worker.status, reason: worker.reason, program: worker.program },
      [worker.program?.name, worker.dispatchName, worker.title, worker.address, LABELS[worker.status], statusLabel(worker), needsAttention(worker) && "需要我"]);
  };
  for (const p of tree.projects) {
    if (p.offline) continue;
    const project = [p.name, p.qualifier, p.machine].filter(Boolean).join(" · ");
    const folder = w => {
      const space = w.spaces.find(s => s.active) || w.spaces[0];
      return { path: w.path, machine: p.machine, branch: w.name, space: space?.id,
        tab: space?.tabId, resume: lastWorker(w, recent)?.address };
    };
    const root = p.worktrees[0] || { name: p.name, path: p.root, spaces: [], workers: [] };
    if (!root.prunable) add("project", p.name, [p.machine, p.root].filter(Boolean).join(" · "), folder(root));
    for (const w of p.worktrees) {
      if (w.prunable) continue;
      add("worktree", w.name, project, folder(w), [w.path]);
      for (const worker of w.workers) addWorker(worker, project + " / " + w.name);
    }
  }
  const tabs = new Map(snap.spaces.flatMap(space => space.tabs.map(tab => [tab.id, { space, tab }])));
  for (const w of tree.loose) addWorker(w, tabs.get(w.tab)?.space.name || w.cwd);
  for (const pane of snap.panes) {
    const item = tabs.get(pane.tab);
    if (!item || !pane.terminal || listed.has(pane.terminal)) continue;
    const { space, tab } = item;
    if (space.machine && !snap.machines.some(m => m.name === space.machine && m.layout === "ready")) continue;
    const title = taskName(pane.title, pane.program, pane.terminal);
    add("terminal", pane.name || (tab.named && tab.name) || title || pane.program?.name || "终端",
      [space.name, space.machine, pane.branch || basename(pane.cwd)].filter(Boolean).join(" · "),
      { address: pane.terminal }, [pane.cwd, tab.name, space.machine]);
  }
  const current = snap.focused?.shown || snap.focused?.terminal;
  return rows.sort((a, b) => a.rank - b.rank).map(({ rank, ...row }) => ({
    ...row, recent: rank !== Infinity, current: Boolean(current && row.address === current),
  }));
}

export function searchTargets(rows, query) {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  const words = q.split(/\s+/);
  const score = row => row.name.toLowerCase() === q || row.address === q ? 0 :
    row.name.toLowerCase().startsWith(q) ? 1 : row.name.toLowerCase().includes(q) ? 2 : 3;
  return rows.filter(r => words.every(w => r.search.includes(w))).sort((a, b) => score(a) - score(b));
}

export function currentWorktree(tree, snap) {
  const focus = snap.focused, space = snap.spaces.find(s => s.active);
  if (!focus || !space || focus.space !== space.id || !space.tabs.some(tab => tab.active && tab.id === focus.tab)) return null;
  const candidates = tree.projects.filter(p => !p.offline && (p.machine ?? null) === (space.machine ?? null))
    .flatMap(p => p.worktrees);
  const worker = candidates.find(w => w.workers.some(a => a.active));
  if (worker) return worker;
  const cwd = focus.cwd || snap.panes.find(p => p.pane === focus.pane && p.tab === focus.tab)?.cwd;
  return candidates.filter(w => contains(w.path, cwd)).sort((a, b) => b.path.length - a.path.length)[0] || null;
}
