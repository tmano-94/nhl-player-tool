/* NHL Player Tool — static single-page app. No dependencies; data comes from ./data/*.json */
"use strict";

const D = { skaters: [], goalies: [], teams: [], edge: null, meta: null, byId: new Map() };
const MAX_COMPARE = 3;
// Build stamp from the script URL (set by the deploy workflow) so browsers refetch data after each deploy
const BUILD = (() => { try { return new URL(document.currentScript.src).searchParams.get("v") || ""; } catch { return ""; } })();

// ---------------------------------------------------------------- formatting
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const isNum = (v) => typeof v === "number" && isFinite(v);
function fixed(v, d) { return isNum(v) ? v.toFixed(d) : "–"; }
function toi(v) {
  if (!isNum(v)) return "–";
  const m = Math.floor(v), s = Math.round((v - m) * 60);
  return s === 60 ? `${m + 1}:00` : `${m}:${String(s).padStart(2, "0")}`;
}
function money(v) {
  if (!isNum(v)) return "–";
  const sign = v < 0 ? "-" : "", a = Math.abs(v);
  if (a >= 1e6) return `${sign}$${parseFloat((a / 1e6).toFixed(2))}M`;
  return `${sign}$${Math.round(a / 1e3)}K`;
}
function signed(v, d = 1) { return isNum(v) ? (v > 0 ? "+" : "") + v.toFixed(d) : "–"; }
function svp(v) { return isNum(v) ? v.toFixed(3).replace(/^0/, "") : "–"; }
function ordinal(n) { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

// ---------------------------------------------------------------- metric dictionary
const M = {
  ptsPer60: { l: "Points / 60", f: (v) => fixed(v, 2) },
  gPer60: { l: "Goals / 60", f: (v) => fixed(v, 2) },
  aPer60: { l: "Assists / 60", f: (v) => fixed(v, 2) },
  sogPer60: { l: "Shots / 60", f: (v) => fixed(v, 2) },
  ptsPerGp: { l: "Points / game", f: (v) => fixed(v, 2) },
  shPct: { l: "Shooting %", f: (v) => fixed(v, 1) },
  ppPts: { l: "Power-play points", f: (v) => fixed(v, 0) },
  cfRel: { l: "Corsi rel.", d: "Even strength", f: (v) => signed(v) },
  ffRel: { l: "Fenwick rel.", d: "Even strength", f: (v) => signed(v) },
  cfPct: { l: "Corsi %", f: (v) => fixed(v, 1) },
  xgfPct: { l: "Expected goals %", d: "xGF ÷ (xGF + xGA)", f: (v) => fixed(v, 1) },
  evGf60: { l: "On-ice GF / 60", d: "Even strength", f: (v) => fixed(v, 1) },
  evGa60: { l: "On-ice GA / 60", d: "Even strength, lower is better", f: (v) => fixed(v, 1), lower: true },
  ePm: { l: "Expected +/-", f: (v) => signed(v) },
  pdo: { l: "PDO", f: (v) => fixed(v, 1) },
  hitPer60: { l: "Hits / 60", f: (v) => fixed(v, 2) },
  blkPer60: { l: "Blocks / 60", f: (v) => fixed(v, 2) },
  takePer60: { l: "Takeaways / 60", f: (v) => fixed(v, 2) },
  atoi: { l: "Ice time / game", f: toi },
  psPer82: { l: "Point shares / 82", f: (v) => fixed(v, 1) },
  capValue: { l: "Points per $1M", d: "82-game pace ÷ cap hit", f: (v) => fixed(v, 1) },
  foPct: { l: "Faceoff %", d: "Min. 50 draws", f: (v) => fixed(v, 1) },
  svPct: { l: "Save %", f: svp },
  gaa: { l: "Goals against avg.", d: "Lower is better", f: (v) => fixed(v, 2), lower: true },
  gsaa: { l: "Goals saved above avg.", f: (v) => signed(v) },
  gsaaPer60: { l: "GSAA / 60", f: (v) => signed(v, 3) },
  qsPct: { l: "Quality start %", f: svp },
  gps: { l: "Goalie point shares", f: (v) => fixed(v, 1) },
};
const SK_GROUPS = [
  ["Scoring", ["ptsPer60", "gPer60", "aPer60", "sogPer60", "shPct", "ppPts"]],
  ["Play driving", ["cfRel", "ffRel", "xgfPct", "evGf60", "evGa60", "ePm"]],
  ["Physical and defensive", ["hitPer60", "blkPer60", "takePer60"]],
  ["Usage and value", ["atoi", "psPer82", "capValue", "foPct"]],
];
const G_GROUPS = [["Goaltending", ["svPct", "gaa", "gsaa", "gsaaPer60", "qsPct", "gps"]]];
const SIM_KEYS = ["ptsPer60", "gPer60", "aPer60", "sogPer60", "cfRel", "xgfPct", "evGa60", "hitPer60", "blkPer60", "takePer60", "atoi"];

// percentile -> colour: red line (0) through grey (50) to blue line (100)
function pctColor(p) {
  const lerp = (a, b, t) => Math.round(a + (b - a) * t);
  const red = [200, 32, 47], mid = [185, 195, 203], blue = [31, 79, 168];
  const [a, b, t] = p < 50 ? [red, mid, p / 50] : [mid, blue, (p - 50) / 50];
  return `rgb(${lerp(a[0], b[0], t)},${lerp(a[1], b[1], t)},${lerp(a[2], b[2], t)})`;
}

// ---------------------------------------------------------------- compare state
const store = {
  get() { try { return JSON.parse(localStorage.getItem("nhlscout.compare") || "[]"); } catch { return []; } },
  set(v) { try { localStorage.setItem("nhlscout.compare", JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
let compare = [];
function kindOf(id) { const p = D.byId.get(id); return p && p.posGroup === "G" ? "G" : "S"; }
function toggleCompare(id) {
  if (compare.includes(id)) compare = compare.filter((x) => x !== id);
  else {
    // skaters and goalies have different metrics, so a list holds one kind
    if (compare.length && kindOf(compare[0]) !== kindOf(id)) compare = [];
    compare = [...compare, id].slice(-MAX_COMPARE);
  }
  store.set(compare);
  renderTray();
  document.querySelectorAll(`[data-pick="${CSS.escape(id)}"]`).forEach((b) => b.setAttribute("aria-pressed", compare.includes(id)));
  if (location.hash.startsWith("#/compare")) location.hash = "#/compare/" + compare.join(",");
}
function renderTray() {
  const t = document.getElementById("tray");
  if (!compare.length || location.hash.startsWith("#/compare")) { t.hidden = true; return; }
  t.hidden = false;
  t.innerHTML = compare.map((id) => {
    const p = D.byId.get(id);
    return `<span class="tp">${esc(p.name)}<button type="button" data-unpick="${esc(id)}" aria-label="Remove ${esc(p.name)} from comparison">×</button></span>`;
  }).join("") + `<a class="btn" href="#/compare/${compare.join(",")}">Compare ${compare.length > 1 ? compare.length + " players" : ""}</a>`;
}
const pickBtn = (p) => `<button type="button" class="pick" data-pick="${esc(p.id)}" aria-pressed="${compare.includes(p.id)}" aria-label="Add ${esc(p.name)} to comparison" title="Add to comparison">+</button>`;

// ---------------------------------------------------------------- shared bits
const teamName = (abbr) => (D.teams.find((t) => t.abbr === abbr) || {}).name || abbr;
const playerLink = (p) => `<a href="#/player/${encodeURIComponent(p.id)}">${esc(p.name)}</a>`;
const posLabel = (p) => ({ C: "Centre", LW: "Left wing", RW: "Right wing", D: "Defence", G: "Goalie", F: "Forward", W: "Wing" }[p.pos] || p.pos);

function percentileRow(p, k) {
  const m = M[k], pct = p.pct?.[k], v = p[k];
  const has = isNum(pct);
  return `<div class="prow${has ? "" : " na"}">
    <span class="lab" title="${esc(m.d || "")}">${esc(m.l)}</span>
    <span class="track" role="img" aria-label="${esc(m.l)}: ${has ? ordinal(pct) + " percentile" : "no percentile"}">${has ? `<span class="fill" style="width:${pct}%;background:${pctColor(pct)}"></span>` : ""}</span>
    <span class="val">${m.f(v)}</span>
    <span class="pc" style="color:${has ? pctColor(pct) : ""}">${has ? pct : "–"}</span>
  </div>`;
}

// ---------------------------------------------------------------- players list
const COLSETS = {
  S: {
    Scoring: [["g", "G"], ["a", "A"], ["pts", "PTS"], ["ptsPerGp", "P/GP", 2], ["ptsPer60", "P/60", 2], ["ppPts", "PPP"], ["sog", "SOG"], ["shPct", "SH%", 1], ["pm", "+/-", "s0"]],
    Advanced: [["cfPct", "CF%", 1], ["cfRel", "CF rel", "s"], ["ffPct", "FF%", 1], ["xgfPct", "xGF%", 1], ["ePm", "xG +/-", "s"], ["pdo", "PDO", 1], ["ozsPct", "OZ start %", 1], ["ps", "PS", 1]],
    Usage: [["atoi", "TOI/GP", "toi"], ["evToiGp", "EV", "toi"], ["ppToiGp", "PP", "toi"], ["shToiGp", "SH", "toi"], ["hit", "Hits"], ["blk", "Blocks"], ["take", "Take"], ["give", "Give"], ["foPct", "FO%", 1]],
    Contract: [["capHit", "Cap hit", "$"], ["expiry", "Expires"], ["faType", "Status", "t"], ["yearsLeft", "Yrs left"], ["pts82", "Pts/82", 1], ["capValue", "Pts per $1M", 1]],
  },
  G: {
    Goaltending: [["gs", "GS"], ["w", "W"], ["l", "L"], ["otl", "OTL"], ["svPct", "SV%", "sv"], ["gaa", "GAA", 2], ["gsaa", "GSAA", "s"], ["qsPct", "QS%", "sv"], ["so", "SO"]],
    Contract: [["capHit", "Cap hit", "$"], ["expiry", "Expires"], ["faType", "Status", "t"], ["yearsLeft", "Yrs left"]],
  },
};
const CONTRACT_KEYS = new Set(["capHit", "expiry", "faType", "yearsLeft"]);
const cell = (p, k) => (CONTRACT_KEYS.has(k) ? p.contract?.[k] : p[k]);
function fmtCell(v, how) {
  if (how === "$") return money(v);
  if (how === "toi") return toi(v);
  if (how === "s") return signed(v);
  if (how === "s0") return isNum(v) ? (v > 0 ? "+" : "") + v : "–";
  if (how === "sv") return svp(v);
  if (how === "t") return esc(v || "–");
  if (isNum(how)) return fixed(v, how);
  return v ?? "–";
}

const ui = { kind: "S", q: "", team: "", pos: "", minGp: 5, set: "Scoring", sort: "pts", dir: -1 };

function viewPlayers() {
  const sets = Object.keys(COLSETS[ui.kind]);
  if (!sets.includes(ui.set)) ui.set = sets[0];
  const teams = D.teams.map((t) => `<option value="${t.abbr}"${ui.team === t.abbr ? " selected" : ""}>${esc(t.name)}</option>`).join("");
  const posOpts = ui.kind === "S"
    ? [["", "All skaters"], ["F", "Forwards"], ["C", "Centres"], ["LW", "Left wings"], ["RW", "Right wings"], ["D", "Defence"]].map(([v, l]) => `<option value="${v}"${ui.pos === v ? " selected" : ""}>${l}</option>`).join("")
    : "";
  return `
  <h1 class="page-title">Players</h1>
  <div class="controls">
    <div class="seg" role="group" aria-label="Player type">
      <button type="button" data-kind="S" aria-pressed="${ui.kind === "S"}">Skaters</button>
      <button type="button" data-kind="G" aria-pressed="${ui.kind === "G"}">Goalies</button>
    </div>
    <label>Search<input type="search" id="q" value="${esc(ui.q)}" placeholder="Player name" autocomplete="off" /></label>
    <label>Team<select id="team"><option value="">All teams</option>${teams}</select></label>
    ${ui.kind === "S" ? `<label>Position<select id="pos">${posOpts}</select></label>` : ""}
    <label>Min. games<input type="number" id="mingp" min="0" max="82" value="${ui.minGp}" /></label>
    <div class="seg" role="group" aria-label="Stat view">
      ${sets.map((s) => `<button type="button" data-set="${s}" aria-pressed="${ui.set === s}">${s}</button>`).join("")}
    </div>
  </div>
  <div class="tablewrap"><table id="ptable"></table></div>
  <p class="count" id="pcount"></p>`;
}

function filteredPlayers() {
  const list = ui.kind === "S" ? D.skaters : D.goalies;
  const q = ui.q.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  return list.filter((p) => {
    if ((p.gp || 0) < ui.minGp) return false;
    if (ui.team && p.team !== ui.team) return false;
    if (ui.pos === "F" && p.posGroup !== "F") return false;
    if (ui.pos && ui.pos !== "F" && p.pos !== ui.pos) return false;
    if (q && !p.name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").includes(q)) return false;
    return true;
  });
}

function renderTable() {
  const cols = COLSETS[ui.kind][ui.set];
  const base = [["name", "Player", "l"], ["team", "Team", "l"], ["pos", "Pos", "l"], ["age", "Age"], ["gp", "GP"]];
  const all = [...base, ...cols];
  if (!all.some(([k]) => k === ui.sort)) { ui.sort = cols[ui.kind === "S" && ui.set === "Scoring" ? 2 : 0][0]; ui.dir = -1; }
  const rows = filteredPlayers().sort((a, b) => {
    const x = cell(a, ui.sort), y = cell(b, ui.sort);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return (typeof x === "string" ? x.localeCompare(y) : x - y) * ui.dir;
  });
  const sortAttr = (k) => (k === ui.sort ? ` aria-sort="${ui.dir < 0 ? "descending" : "ascending"}"` : "");
  const head = `<thead><tr><th scope="col"><span class="visually-hidden">Compare</span></th>${all.map(([k, l, how]) => `<th scope="col" data-sort="${k}"${sortAttr(k)} class="${how === "l" || how === "t" ? "l" : ""}" tabindex="0">${l}</th>`).join("")}</tr></thead>`;
  const body = rows.slice(0, 400).map((p) => `<tr>
      <td>${pickBtn(p)}</td>
      <td class="l name">${playerLink(p)}</td>
      <td class="l"><a href="#/team/${p.team}">${p.team}</a>${p.teams.length > 1 ? `<span class="muted" title="Also played for ${esc(p.teams.slice(0, -1).join(", "))}">*</span>` : ""}</td>
      <td class="l">${esc(p.pos)}</td><td>${p.age ?? "–"}</td><td>${p.gp ?? "–"}</td>
      ${cols.map(([k, , how]) => `<td class="${how === "t" ? "l" : "num"}">${fmtCell(cell(p, k), how)}</td>`).join("")}
    </tr>`).join("");
  document.getElementById("ptable").innerHTML = head + `<tbody>${body || `<tr><td colspan="${all.length + 1}" class="l empty">No players match these filters. Lower the minimum games or clear the search.</td></tr>`}</tbody>`;
  document.getElementById("pcount").textContent = `${rows.length} ${ui.kind === "S" ? "skaters" : "goalies"}${rows.length > 400 ? ", showing the first 400" : ""}. Select + to add a player to a comparison.`;
}

function bindPlayers() {
  const rerender = () => { render(); };
  document.querySelectorAll("[data-kind]").forEach((b) => b.onclick = () => { ui.kind = b.dataset.kind; ui.pos = ""; ui.sort = ui.kind === "S" ? "pts" : "gs"; ui.dir = -1; rerender(); });
  document.querySelectorAll("[data-set]").forEach((b) => b.onclick = () => { ui.set = b.dataset.set; rerender(); });
  let t;
  document.getElementById("q").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { ui.q = e.target.value; renderTable(); }, 120); };
  document.getElementById("team").onchange = (e) => { ui.team = e.target.value; renderTable(); };
  const pos = document.getElementById("pos"); if (pos) pos.onchange = (e) => { ui.pos = e.target.value; renderTable(); };
  document.getElementById("mingp").oninput = (e) => { ui.minGp = +e.target.value || 0; renderTable(); };
  const table = document.getElementById("ptable");
  const sortBy = (th) => { const k = th.dataset.sort; if (ui.sort === k) ui.dir *= -1; else { ui.sort = k; ui.dir = ["name", "team", "pos"].includes(k) ? 1 : -1; } renderTable(); };
  table.addEventListener("click", (e) => { const th = e.target.closest("th[data-sort]"); if (th) sortBy(th); });
  table.addEventListener("keydown", (e) => { const th = e.target.closest("th[data-sort]"); if (th && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); sortBy(th); } });
  renderTable();
}

// ---------------------------------------------------------------- player profile
function similarTo(p, n = 6) {
  if (!p.pct) return [];
  const pool = (p.posGroup === "G" ? D.goalies : D.skaters).filter((q) => q.id !== p.id && q.pct && q.posGroup === p.posGroup);
  const keys = p.posGroup === "G" ? G_GROUPS[0][1] : SIM_KEYS;
  const v = (x, k) => (isNum(x.pct[k]) ? x.pct[k] : 50);
  return pool.map((q) => {
    const d = Math.sqrt(keys.reduce((s, k) => s + (v(p, k) - v(q, k)) ** 2, 0) / keys.length);
    return { q, score: Math.max(0, Math.round(100 - d * 1.4)) };
  }).sort((a, b) => b.score - a.score).slice(0, n);
}

function contractBlock(p) {
  const c = p.contract;
  if (!c) return `<p class="muted">No contract found on PuckPedia for this player.</p>`;
  const clauseBy = {};
  (c.clauses || []).forEach(([season, type]) => { (clauseBy[season] ||= []).push(type); });
  const rows = c.future.map((f) => `<tr><td class="l">${f.season}</td><td class="num">${money(f.capHit)}</td><td class="num">${money(f.salary)}</td><td class="num">${f.signingBonus ? money(f.signingBonus) : "–"}</td><td class="num">${f.perfBonus ? money(f.perfBonus) : "–"}</td><td class="l">${(clauseBy[f.season] || []).map((x) => `<span class="chip">${esc(x)}</span>`).join("") || "–"}</td></tr>`).join("");
  const moved = c.team && c.team !== p.team ? `<p class="note">PuckPedia now lists this contract with ${esc(teamName(c.team))}. The stats on this page run through ${D.meta.statsThrough}, when he played for ${esc(teamName(p.team))}.</p>` : "";
  const retained = p.retained?.length ? `<p class="sub">Retained salary also on the books: ${p.retained.map((r) => `${money(r.capHit)} with ${esc(teamName(r.team))}`).join(", ")}.</p>` : "";
  return `${moved}<div class="tablewrap"><table>
    <thead><tr><th class="l">Season</th><th>Cap hit</th><th>Salary</th><th>Signing bonus</th><th>Perf. bonus</th><th class="l">Clauses</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    ${retained}
    <p class="sub" style="margin-top:.6rem">Expires after ${c.expiry ? `${c.expiry - 1}-${String(c.expiry).slice(2)}` : "–"}, then ${esc(c.faType || "free agent")}. <a href="${esc(c.url)}" target="_blank" rel="noopener">See it on PuckPedia</a></p>`;
}

function edgeBlock(p) {
  const det = D.edge.details[String(p.nhlId)];
  const boards = p.edge ? Object.entries(p.edge).map(([k, e]) => {
    const b = D.edge.boards[k];
    return `<span class="chip blue">${ordinal(e.rank)} in ${esc(b.label.toLowerCase())}: ${e.value}</span>`;
  }).join("") : "";
  if (!det && !boards) return "";
  let out = `<section><h2>NHL EDGE tracking</h2>`;
  if (boards) out += `<p class="sub">League top-10 leaderboard placings this season.</p><p>${boards}</p>`;
  if (det) {
    out += `<div class="pgroup"><h3>Skating and shooting</h3>${det.metrics.map((m) => {
      const pc = Math.round(m.pct * 100);
      return `<div class="prow"><span class="lab">${esc(m.label)}</span><span class="track" role="img" aria-label="${ordinal(pc)} percentile"><span class="fill" style="width:${pc}%;background:${pctColor(pc)}"></span></span><span class="val">${fixed(m.value, m.unit ? 1 : 0)}${m.unit ? "&nbsp;" + m.unit : ""}</span><span class="pc" style="color:${pctColor(pc)}">${pc}</span></div>`;
    }).join("")}</div>`;
    const loc = { all: "All shots", high: "High danger", mid: "Mid range", long: "Long range" };
    out += `<div class="pgroup"><h3>Shots on goal by danger zone</h3><div class="tablewrap"><table><thead><tr><th class="l">Zone</th><th>Shots</th><th>League avg.</th><th>Goals</th><th>SH%</th></tr></thead><tbody>${det.shotsByLocation.map((s) => `<tr><td class="l">${loc[s.locationCode] || s.locationCode}</td><td class="num">${s.shots}</td><td class="num muted">${fixed(s.shotsLeagueAvg, 1)}</td><td class="num">${s.goals}</td><td class="num">${fixed(s.shootingPctg * 100, 1)}</td></tr>`).join("")}</tbody></table></div></div>`;
    const z = det.zoneTime;
    out += `<div class="pgroup"><h3>Where he spends his shifts</h3>
      ${[["Offensive zone", z.offensiveZonePctg, z.offensiveZonePercentile, z.offensiveZoneLeagueAvg], ["Neutral zone", z.neutralZonePctg, z.neutralZonePercentile, z.neutralZoneLeagueAvg], ["Defensive zone", z.defensiveZonePctg, z.defensiveZonePercentile, z.defensiveZoneLeagueAvg]]
        .map(([l, v, pc, avg]) => `<div class="prow"><span class="lab">${l}</span><span class="track plain"><span class="fill" style="width:${v * 100}%;background:var(--puck)"></span></span><span class="val">${fixed(v * 100, 1)}%</span><span class="pc muted" title="League average">${fixed(avg * 100, 0)}%</span></div>`).join("")}
      <p class="sub" style="margin-top:.4rem">Right-hand figure is the league average.</p></div>`;
  }
  return out + `</section>`;
}

function viewPlayer(id) {
  const p = D.byId.get(id);
  if (!p) return `<p class="empty">No player with that ID. <a href="#/">Back to players</a></p>`;
  const G = p.posGroup === "G";
  const c = p.contract;
  const face = p.headshot ? `<img src="${esc(p.headshot)}" alt="" onerror="this.replaceWith(document.createTextNode('${p.number ?? esc(p.pos)}'))">` : (p.number ?? esc(p.pos));
  const ledger = G
    ? [["Record", `${p.w}-${p.l}-${p.otl}`], ["Save %", svp(p.svPct)], ["GAA", fixed(p.gaa, 2)], ["GSAA", signed(p.gsaa)], ["Cap hit", money(c?.capHit)], ["Expires", c?.expiry ?? "–"]]
    : [["Points", `${p.pts} <span class="muted" style="font-size:1rem">(${p.g}G ${p.a}A)</span>`], ["Points / game", fixed(p.ptsPerGp, 2)], ["Ice time", toi(p.atoi)], ["xGF%", fixed(p.xgfPct, 1)], ["Cap hit", money(c?.capHit)], ["Expires", c?.expiry ?? "–"]];
  const stats = G
    ? [["GP", p.gp], ["Starts", p.gs], ["Shots against", p.sa], ["Saves", p.sv], ["Shutouts", p.so], ["Quality starts", p.qs], ["Really bad starts", p.rbs], ["GA%-", p.gaPctMinus], ["Minutes", toi(p.min)], ["Point shares", p.gps]]
    : [["GP", p.gp], ["Goals", p.g], ["Assists", p.a], ["+/-", p.pm], ["Even-strength goals", p.evg], ["Power-play goals", p.ppg], ["Shorthanded goals", p.shg], ["Game-winners", p.gwg], ["Shots", p.sog], ["Shot attempts", p.tsa], ["Shots through %", p.thruPct], ["Corsi %", p.cfPct], ["Fenwick %", p.ffPct], ["PDO", p.pdo], ["Off. zone starts %", p.ozsPct], ["xGF / xGA", isNum(p.xgf) ? `${p.xgf} / ${p.xga}` : "–"], ["Point shares", p.ps], ["Hits", p.hit], ["Blocks", p.blk], ["Takeaways", p.take], ["Giveaways", p.give], ["Faceoffs", p.fow + p.fol ? `${p.fow}-${p.fol}` : "–"], ["Avg. shift", isNum(p.shiftLen) ? toi(p.shiftLen) : "–"], ["PIM", p.pim]];
  const usage = G ? "" : `<section><h2>Usage by situation</h2><div class="tablewrap"><table><thead><tr><th class="l">Situation</th><th>TOI / game</th><th>Corsi rel.</th><th>On-ice GF/60</th><th>On-ice GA/60</th></tr></thead><tbody>
    ${[["Even strength", "ev"], ["Power play", "pp"], ["Shorthanded", "sh"]].map(([l, k]) => `<tr><td class="l">${l}</td><td class="num">${toi(p[k + "ToiGp"])}</td><td class="num">${signed(p[k + "CfRel"])}</td><td class="num">${fixed(p[k + "Gf60"], 1)}</td><td class="num">${fixed(p[k + "Ga60"], 1)}</td></tr>`).join("")}
    </tbody></table></div></section>`;
  const groups = (G ? G_GROUPS : SK_GROUPS).map(([title, keys]) => `<div class="pgroup"><h3>${title}</h3>${keys.map((k) => percentileRow(p, k)).join("")}</div>`).join("");
  const minGp = G ? 5 : D.meta.minGpPercentile;
  const pctNote = p.pct ? `Percentile against every ${G ? "goalie" : p.posGroup === "D" ? "defenceman" : "forward"} with ${minGp}+ games. 50 is league average; the red tick marks it.` : "";
  const sim = similarTo(p);
  return `
  <div class="hero">
    <div class="sweater" aria-hidden="true">${face}</div>
    <div>
      <h1>${esc(p.name)}</h1>
      <div class="line"><a class="teamlink" href="#/team/${p.team}">${logoMark(p.team)}${esc(teamName(p.team))}</a>${p.teams.length > 1 ? ` <span class="muted">(also ${esc(p.teams.slice(0, -1).join(", "))})</span>` : ""}. ${posLabel(p)}, age ${p.age}.</div>
      <div class="acts">
        <button type="button" class="btn" data-pick="${esc(p.id)}" aria-pressed="${compare.includes(p.id)}" data-label="1">${compare.includes(p.id) ? "Remove from comparison" : "Add to comparison"}</button>
        <a class="btn ghost" href="https://www.hockey-reference.com/players/${p.id[0]}/${esc(p.id)}.html" target="_blank" rel="noopener">Hockey Reference page</a>
      </div>
    </div>
  </div>
  <dl class="ledger">${ledger.map(([k, v]) => `<div><dt>${k}</dt><dd class="num">${v}</dd></div>`).join("")}</dl>
  <div class="cols">
    <div>
      <section><h2>Scouting profile</h2>
        ${p.pct ? `<p class="sub">${pctNote}</p>${groups}` : `<p class="note">Only ${p.gp} games played, so there's not enough to rank him yet. Percentiles start at ${minGp} games.</p>`}
      </section>
      ${edgeBlock(p)}
    </div>
    <div>
      <section><h2>Season ${D.meta.season}</h2><dl class="kv">${stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${v ?? "–"}</dd></div>`).join("")}</dl></section>
      ${usage}
      ${sim.length ? `<section><h2>Similar players</h2><p class="sub">Closest statistical profiles among ${G ? "goalies" : p.posGroup === "D" ? "defencemen" : "forwards"}, matched on percentile ranks.</p>
        <ul class="similar">${sim.map(({ q, score }) => `<li><span>${playerLink(q)} <span class="muted">${q.team}, ${money(q.contract?.capHit)}</span></span><a href="#/compare/${encodeURIComponent(p.id)},${encodeURIComponent(q.id)}">Compare (${score}% match)</a></li>`).join("")}</ul></section>` : ""}
    </div>
  </div>
  <section><h2>Contract</h2>${contractBlock(p)}</section>
  ${valuePanel(p)}`;
}

// ---------------------------------------------------------------- compare
function viewCompare(param) {
  if (param !== undefined) {
    const ids = decodeURIComponent(param).split(",").filter((x) => D.byId.has(x)).slice(0, MAX_COMPARE);
    compare = ids; store.set(compare);
  }
  const ps = compare.map((id) => D.byId.get(id));
  const all = [...D.skaters, ...D.goalies];
  const picker = `<div class="picker">
    <label for="addp" class="visually-hidden">Add a player</label>
    <input type="search" id="addp" list="plist" placeholder="${ps.length >= MAX_COMPARE ? "Remove a player to add another" : "Type a name to add a player"}" ${ps.length >= MAX_COMPARE ? "disabled" : ""} autocomplete="off" />
    <datalist id="plist">${all.map((p) => `<option value="${esc(p.name)} (${p.team}, ${p.pos})"></option>`).join("")}</datalist>
    ${ps.length ? `<button type="button" class="btn ghost" id="clearc">Clear</button>` : ""}
  </div>`;
  if (ps.length < 2) {
    return `<h1 style="font-size:var(--s4);margin-bottom:1rem">Compare players</h1>${picker}
      <p class="empty">${ps.length ? `${esc(ps[0].name)} is ready. Add one or two more players to see them side by side.` : "Pick two or three players to put them head to head. You can also add players with + on the Players page."}</p>`;
  }
  const G = ps[0].posGroup === "G";
  const n = ps.length;
  const groups = G ? G_GROUPS : SK_GROUPS;
  const who = ps.map((p, i) => `<div class="who${n === 2 && i === 1 ? " right" : ""}">
      <h2><span class="sw" style="background:${PLAYER_COLORS[i]}" aria-hidden="true"></span>${playerLink(p)}</h2>
      <div class="line">${logoMark(p.team)}${p.team}, ${esc(p.pos)}, age ${p.age}, ${p.gp} GP</div>
      <button type="button" class="x" data-unpick="${esc(p.id)}">Remove</button>
    </div>`);
  const header = n === 2 ? `<div class="vs n2">${who[0]}<div class="mark" aria-hidden="true">vs</div>${who[1]}</div>` : `<div class="vs n3">${who.join("")}</div>`;

  // Winner of each category = highest percentile (percentiles already flip "lower is better" stats).
  // A tie at the top, or a missing value, means nobody wins that row.
  const lastName = (p) => p.name.split(" ").slice(-1)[0];
  const winnerOf = (k) => {
    const vals = ps.map((p) => p.pct?.[k]);
    if (vals.filter(isNum).length < 2) return -1;
    const top = Math.max(...vals.filter(isNum));
    return vals.filter((v) => v === top).length === 1 ? vals.indexOf(top) : -1;
  };
  const tally = ps.map(() => 0);
  let counted = 0, tied = 0;
  const side = (p, i, k, cls, w) => {
    const pct = p.pct?.[k];
    const has = isNum(pct);
    const state = w < 0 ? "" : w === i ? " win" : " lose";
    return `<div class="fo-side ${cls}${state}">
      <div class="fo-track"><span class="fo-bar" style="width:${has ? pct : 0}%;background:${has ? pctColor(pct) : "transparent"}"></span></div>
      <span class="t"><b>${has ? pct : "–"}</b> <span class="raw">${M[k].f(p[k])}</span></span>${w === i ? `<span class="visually-hidden"> (better)</span>` : ""}</div>`;
  };
  const rows = groups.map(([title, keys]) => {
    const gt = ps.map(() => 0);
    const body = keys.map((k) => {
      const w = winnerOf(k);
      const valid = ps.filter((p) => isNum(p.pct?.[k])).length >= 2;
      if (valid) { counted++; if (w < 0) tied++; else { tally[w]++; gt[w]++; } }
      const arrow = n === 2 && w >= 0 ? `<span class="fo-arrow ${w === 0 ? "l" : "r"}" aria-hidden="true"></span>` : "";
      const lab = `<div class="fo-lab">${arrow}${esc(M[k].l)}${M[k].d ? `<small>${esc(M[k].d)}</small>` : ""}</div>`;
      return n === 2
        ? `<div class="fo-row">${side(ps[0], 0, k, "left", w)}${lab}${side(ps[1], 1, k, "", w)}</div>`
        : `<div class="fo-row n3">${lab}${ps.map((p, i) => side(p, i, k, "", w)).join("")}</div>`;
    }).join("");
    const gl = ps.map((p, i) => `${esc(lastName(p))} ${gt[i]}`).join(", ");
    return `<div class="fo-group">${title}<small>${gl}</small></div>${body}`;
  }).join("");

  const lead = Math.max(...tally), leaders = tally.filter((t) => t === lead).length;
  const scoreboard = `<div class="scoreboard n${n}" role="group" aria-label="Categories won">
    <div class="sb-row">${ps.map((p, i) => `<div class="sb-team${tally[i] === lead && leaders === 1 ? " lead" : ""}"><span class="sb-name">${esc(lastName(p))}</span><span class="sb-n">${tally[i]}</span></div>`).join(n === 2 ? `<span class="sb-dash" aria-hidden="true">–</span>` : "")}</div>
    <p class="sb-cap">Categories won out of ${counted}${tied ? `, ${tied} tied` : ""}. ${leaders === 1 ? `${esc(ps[tally.indexOf(lead)].name)} is better in more of them.` : "Dead even."}</p>
  </div>`;

  const money3 = [
    ["Cap hit", (p) => p.contract?.capHit, money, -1],
    ["Contract expires", (p) => p.contract?.expiry, (v) => v ?? "–", 0],
    ["Years left", (p) => p.contract?.yearsLeft, (v) => v ?? "–", 0],
    ["Status at expiry", (p) => p.contract?.faType, (v) => esc(v || "–"), 0],
    ...(G ? [["Wins", (p) => p.w, (v) => v, 1], ["Games", (p) => p.gp, (v) => v, 0]] : [["Points / 82 pace", (p) => p.pts82, (v) => fixed(v, 1), 1], ["Points per $1M", (p) => p.capValue, (v) => fixed(v, 1), 1], ["Goals", (p) => p.g, (v) => v, 1], ["Points", (p) => p.pts, (v) => v, 1]]),
  ];
  const ctable = `<div class="tablewrap"><table><thead><tr><th class="l"></th>${ps.map((p) => `<th>${esc(p.name)}</th>`).join("")}</tr></thead><tbody>
    ${money3.map(([l, get, f, dir]) => {
      const vals = ps.map(get);
      const nums = vals.filter(isNum);
      const target = dir === 0 || !nums.length ? null : dir > 0 ? Math.max(...nums) : Math.min(...nums);
      return `<tr><td class="l">${l}</td>${vals.map((v) => `<td class="num${target !== null && v === target ? " hot" : ""}">${f(v)}</td>`).join("")}</tr>`;
    }).join("")}</tbody></table></div>`;

  return `<h1 style="font-size:var(--s4);margin-bottom:1rem">Compare players</h1>${picker}${header}${scoreboard}
    <section><div class="faceoff n${n}">${rows}</div>
    <p class="sub" style="margin-top:.6rem">In each category the better player keeps a solid bar and a dark score${n === 2 ? ", and the arrow points his way" : ""}; the other ${n === 2 ? "fades" : "players fade"}. Bars show percentile within position group: blue is above league average, red is below. The raw stat sits beside each percentile.</p></section>
    <div class="cmp-pair">
      <section class="cmp-money"><h2>Contract and production</h2>${ctable}</section>
    <section class="radar-wrap"><h2>Profile shape</h2>
      <div class="rlegend" aria-hidden="true">${ps.map((p, i) => `<span><i style="background:${PLAYER_COLORS[i]}"></i>${esc(p.name)}</span>`).join("")}</div>
      <div class="radar" id="radar"></div>
      ${new Set(ps.map((p) => p.posGroup)).size > 1 ? `<p class="note">These players play different positions, so each is ranked against his own group: ${ps.map((p) => `${esc(p.name.split(" ").slice(-1)[0])} against ${GROUP_LABEL[p.posGroup][1]}`).join(", ")}.</p>` : ""}
      <p class="sub">Each spoke is a percentile within position group, from 0 at the centre to 100 at the edge. The dashed red ring is league average (50). A bigger shape means a better player across these stats. Hover or use the arrow keys for the numbers.</p>
    </section>
    </div>`;
}

function bindCompare() {
  const rh = document.getElementById("radar");
  if (rh && compare.length >= 2) {
    const ps = compare.map((id) => D.byId.get(id));
    const draw = () => drawRadar(rh, ps, ps[0].posGroup === "G" ? RADAR_G : RADAR_S);
    draw();
    onResize = draw;
  }
  const inp = document.getElementById("addp");
  if (inp) inp.onchange = () => {
    const v = inp.value;
    const all = [...D.skaters, ...D.goalies];
    const p = all.find((x) => `${x.name} (${x.team}, ${x.pos})` === v) || all.find((x) => x.name.toLowerCase() === v.toLowerCase());
    if (p && !compare.includes(p.id)) toggleCompare(p.id);
  };
  const c = document.getElementById("clearc");
  if (c) c.onclick = () => { compare = []; store.set(compare); location.hash = "#/compare/"; };
}

// ---------------------------------------------------------------- radar chart (compare)
// Player identity colours (validated for colour-blind separation and 3:1 contrast on white).
// Blue/red are reserved for above/below average, so players get teal, amber and purple.
const PLAYER_COLORS = ["#00A091", "#CC6E00", "#8E5BC9"];
// [stat, label, short label for narrow screens]
const RADAR_S = [["ptsPer60", "Points", "Points"], ["gPer60", "Goals", "Goals"], ["sogPer60", "Shots", "Shots"], ["xgfPct", "Expected goals %", "xG%"], ["cfRel", "Corsi rel.", "Corsi"], ["hitPer60", "Hits", "Hits"], ["blkPer60", "Blocks", "Blocks"], ["atoi", "Ice time", "TOI"]];
const RADAR_G = [["svPct", "Save %", "SV%"], ["gaa", "Goals against", "GAA"], ["gsaa", "GSAA", "GSAA"], ["gsaaPer60", "GSAA / 60", "GSAA/60"], ["qsPct", "Quality starts", "QS%"], ["gps", "Point shares", "GPS"]];

function drawRadar(host, ps, axes) {
  host.textContent = "";
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; };
  const W = Math.min(560, Math.max(300, host.clientWidth || 500));
  const pad = W < 420 ? 62 : 92, R = W / 2 - pad, cx = W / 2, cy = R + 34, H = cy + R + 34;
  const N = axes.length;
  const ang = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / N;
  const pt = (i, v) => [cx + Math.cos(ang(i)) * R * (v / 100), cy + Math.sin(ang(i)) * R * (v / 100)];
  const poly = (v) => axes.map((_, i) => pt(i, typeof v === "function" ? v(i) : v).join(",")).join(" ");
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "rsvg", role: "img", tabindex: "0",
    "aria-label": `Radar chart comparing ${ps.map((p) => p.name).join(", ")} on ${axes.map((a) => a[1]).join(", ")}, as percentiles.` }, host);

  [20, 40, 60, 80, 100].forEach((v) => el("polygon", { points: poly(v), class: "rring" }, svg));
  el("polygon", { points: poly(50), class: "ravg" }, svg);
  const spokes = axes.map((_, i) => { const [x, y] = pt(i, 100); return el("line", { x1: cx, y1: cy, x2: x, y2: y, class: "rspoke" }, svg); });
  const narrow = W < 420;
  axes.forEach(([, long, short], i) => {
    const label = narrow ? short : long;
    const [x, y] = pt(i, 100), a = ang(i), c = Math.cos(a), sn = Math.sin(a);
    const t = el("text", { x: x + c * 14, y: y + sn * 14 + (sn > 0.3 ? 12 : sn < -0.3 ? -4 : 4), "text-anchor": Math.abs(c) < 0.3 ? "middle" : c > 0 ? "start" : "end", class: "rlabel" }, svg);
    t.textContent = label;
  });
  const pctOf = (p, k) => (isNum(p.pct?.[k]) ? p.pct[k] : null);
  ps.forEach((p, j) => {
    const col = PLAYER_COLORS[j];
    el("polygon", { points: poly((i) => pctOf(p, axes[i][0]) ?? 0), fill: col, "fill-opacity": ps.length > 2 ? 0.07 : 0.13, class: "rshape", stroke: col }, svg);
  });
  ps.forEach((p, j) => {
    axes.forEach(([k], i) => {
      const v = pctOf(p, k);
      const [x, y] = pt(i, v ?? 0);
      el("circle", { cx: x, cy: y, r: 5, fill: v == null ? "#fff" : PLAYER_COLORS[j], stroke: v == null ? PLAYER_COLORS[j] : "#fff", class: "rdot" }, svg);
    });
  });

  // one tooltip per spoke listing every player
  const tip = document.createElement("div"); tip.className = "vtip"; tip.hidden = true; host.appendChild(tip);
  let cur = -1;
  const show = (i) => {
    cur = i;
    spokes.forEach((s, j) => s.classList.toggle("on", j === i));
    const [k, label] = axes[i];
    tip.textContent = "";
    const h = document.createElement("div"); h.className = "vtip-h"; h.textContent = label; tip.appendChild(h);
    ps.forEach((p, j) => {
      const row = document.createElement("div"); row.className = "rtip-row";
      const key = document.createElement("span"); key.className = "rkey"; key.style.background = PLAYER_COLORS[j];
      const b = document.createElement("b"); const v = pctOf(p, k); b.textContent = v == null ? "–" : String(v);
      row.append(key, b, document.createTextNode(` ${p.name.split(" ").slice(-1)[0]} (${M[k].f(p[k])})`));
      tip.appendChild(row);
    });
    tip.hidden = false;
    const box = svg.getBoundingClientRect(), k2 = box.width / W;
    const [x, y] = pt(i, 108);
    const left = Math.max(0, Math.min(x * k2 + svg.offsetLeft - tip.offsetWidth / 2, host.clientWidth - tip.offsetWidth));
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(0, y * k2 - tip.offsetHeight - 10)}px`;
  };
  const hide = () => { cur = -1; tip.hidden = true; spokes.forEach((s) => s.classList.remove("on")); };
  svg.addEventListener("pointermove", (e) => {
    const box = svg.getBoundingClientRect(), k2 = W / box.width;
    const x = (e.clientX - box.left) * k2 - cx, y = (e.clientY - box.top) * k2 - cy;
    if (Math.hypot(x, y) < 8 || Math.hypot(x, y) > R + 60) { hide(); return; }
    let a = Math.atan2(y, x) + Math.PI / 2; if (a < 0) a += 2 * Math.PI;
    const i = Math.round(a / ((2 * Math.PI) / N)) % N;
    if (i !== cur) show(i);
  });
  svg.addEventListener("pointerleave", hide);
  svg.addEventListener("blur", hide);
  svg.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); show((cur + 1 + N) % N); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); show((cur - 1 + 2 * N) % N); }
    else if (e.key === "Escape") hide();
  });
}

// ---------------------------------------------------------------- contract value
// Performance vs cap hit. A least-squares line through everyone in the position group
// gives the "expected" output for each cap hit; distance from that line is value.
const VALUE_METRICS = {
  S: [
    { k: "pts82", l: "Points per 82 games", short: "pts/82", get: (p) => (p.gp ? (p.pts / p.gp) * 82 : null), f: (v) => fixed(v, 1) },
    { k: "g82", l: "Goals per 82 games", short: "goals/82", get: (p) => (p.gp ? (p.g / p.gp) * 82 : null), f: (v) => fixed(v, 1) },
    { k: "psPer82", l: "Point shares per 82 games", short: "PS/82", get: (p) => p.psPer82, f: (v) => fixed(v, 1) },
    { k: "xgfPct", l: "Expected goals %", short: "xGF%", get: (p) => p.xgfPct, f: (v) => fixed(v, 1) },
  ],
  G: [
    { k: "gsaaPer60", l: "Goals saved above average per 60", short: "GSAA/60", get: (p) => p.gsaaPer60, f: (v) => signed(v, 2) },
    { k: "svPct", l: "Save %", short: "SV%", get: (p) => p.svPct, f: svp },
  ],
};
const GROUP_LABEL = { F: ["forward", "forwards"], D: ["defenceman", "defencemen"], G: ["goalie", "goalies"] };
const VALUE_MIN_GP = { F: 10, D: 10, G: 6 };

function valueModel(group, metricKey, minGp) {
  const metric = VALUE_METRICS[group === "G" ? "G" : "S"].find((m) => m.k === metricKey) || VALUE_METRICS[group === "G" ? "G" : "S"][0];
  const src = group === "G" ? D.goalies : D.skaters;
  const rows = src
    .filter((p) => p.posGroup === group && (p.gp || 0) >= minGp && isNum(p.contract?.capHit))
    .map((p) => ({ p, x: p.contract.capHit / 1e6, y: metric.get(p) }))
    .filter((r) => isNum(r.y));
  const n = rows.length;
  const mx = rows.reduce((s, r) => s + r.x, 0) / n, my = rows.reduce((s, r) => s + r.y, 0) / n;
  const sxy = rows.reduce((s, r) => s + (r.x - mx) * (r.y - my), 0), sxx = rows.reduce((s, r) => s + (r.x - mx) ** 2, 0);
  const b = sxx ? sxy / sxx : 0, a = my - b * mx;
  rows.forEach((r) => { r.exp = a + b * r.x; r.res = r.y - r.exp; });
  const sd = Math.sqrt(rows.reduce((s, r) => s + r.res ** 2, 0) / Math.max(1, n - 2)) || 1;
  rows.forEach((r) => { r.z = r.res / sd; });
  const ranked = [...rows].sort((p, q) => q.res - p.res);
  ranked.forEach((r, i) => { r.rank = i + 1; });
  return { group, metric, minGp, rows, a, b, sd, n, byId: new Map(rows.map((r) => [r.p.id, r])) };
}
const valueColor = (z) => pctColor(Math.max(0, Math.min(100, 50 + z * 25)));

function niceTicks(lo, hi, count) {
  const span = hi - lo || 1, step0 = span / count, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => span / s <= count) || mag * 10;
  const L = Math.floor(lo / step) * step, H = Math.ceil(hi / step) * step;
  const out = [];
  for (let v = L; v <= H + 1e-9; v += step) out.push(+v.toFixed(6));
  return { ticks: out, lo: L, hi: H };
}

function drawValueChart(host, model, { focus = [], team = "", compact = false } = {}) {
  host.textContent = "";
  if (model.n < 5) { host.textContent = "Not enough players with a contract to chart."; return; }
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; };
  const W = Math.max(300, host.clientWidth || 700);
  const H = compact ? Math.min(340, Math.max(260, W * 0.55)) : Math.min(540, Math.max(320, W * 0.52));
  const m = { t: 14, r: 18, b: 46, l: 54 };
  const xs = niceTicks(0, Math.max(...model.rows.map((r) => r.x)), W < 500 ? 4 : 7);
  const ys0 = model.rows.map((r) => r.y);
  const ys = niceTicks(Math.min(...ys0), Math.max(...ys0), compact ? 5 : 6);
  const X = (v) => m.l + ((v - xs.lo) / (xs.hi - xs.lo)) * (W - m.l - m.r);
  const Y = (v) => H - m.b - ((v - ys.lo) / (ys.hi - ys.lo)) * (H - m.t - m.b);
  const metric = model.metric;
  const fmtY = (v) => (metric.k === "svPct" ? svp(v) : Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) < 1 ? 2 : 1));

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", class: "vsvg", role: "img",
    "aria-label": `Scatter chart of ${metric.l.toLowerCase()} against cap hit for ${model.n} ${GROUP_LABEL[model.group][1]}. Dots above the dashed trend line produce more than expected for their cap hit.` }, host);
  const grid = el("g", { class: "vgrid" }, svg);
  ys.ticks.forEach((t) => {
    el("line", { x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t) }, grid);
    const tx = el("text", { x: m.l - 8, y: Y(t) + 4, "text-anchor": "end" }, grid); tx.textContent = fmtY(t);
  });
  xs.ticks.forEach((t) => {
    const tx = el("text", { x: X(t), y: H - m.b + 18, "text-anchor": "middle" }, grid); tx.textContent = `$${t}M`;
  });
  el("line", { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, class: "vaxis" }, svg);
  const xl = el("text", { x: (m.l + W - m.r) / 2, y: H - 6, "text-anchor": "middle", class: "vlab" }, svg); xl.textContent = `Cap hit, ${D.meta.season}`;
  const yl = el("text", { x: 14, y: (m.t + H - m.b) / 2, "text-anchor": "middle", class: "vlab", transform: `rotate(-90 14 ${(m.t + H - m.b) / 2})` }, svg); yl.textContent = metric.l;

  // expected line, clipped to the plot
  const x0 = xs.lo, x1 = xs.hi;
  const clampY = (v) => Math.max(ys.lo, Math.min(ys.hi, v));
  el("line", { x1: X(x0), y1: Y(clampY(model.a + model.b * x0)), x2: X(x1), y2: Y(clampY(model.a + model.b * x1)), class: "vtrend" }, svg);

  const focusSet = new Set(focus);
  const dim = (r) => team && r.p.team !== team;
  const dots = el("g", {}, svg);
  const order = [...model.rows].sort((a, b) => (focusSet.has(a.p.id) || a.p.team === team) - (focusSet.has(b.p.id) || b.p.team === team));
  order.forEach((r) => {
    const f = focusSet.has(r.p.id);
    r.cx = X(r.x); r.cy = Y(r.y);
    el("circle", { cx: r.cx, cy: r.cy, r: f ? 7 : 4.5, fill: valueColor(r.z), class: `vdot${f ? " focus" : ""}${dim(r) ? " dim" : ""}` }, dots);
  });
  // direct labels: focused players, plus team players when a team is highlighted
  const labelled = model.rows.filter((r) => focusSet.has(r.p.id) || (team && r.p.team === team));
  // greedy placement: focused players first, skip any label that would collide
  const placed = [];
  const fits = (b) => placed.every((q) => b.x2 < q.x1 || b.x1 > q.x2 || b.y2 < q.y1 || b.y1 > q.y2);
  labelled.sort((a, b) => focusSet.has(b.p.id) - focusSet.has(a.p.id) || b.y - a.y).forEach((r) => {
    const txt = r.p.name.split(" ").slice(-1)[0], w = txt.length * 7.2 + 4, f = focusSet.has(r.p.id);
    const tries = [[10, 4, "start"], [-10, 4, "end"], [6, -9, "start"], [6, 17, "start"]];
    for (const [dx, dy, anchor] of tries) {
      const x1 = anchor === "start" ? r.cx + dx : r.cx + dx - w, b = { x1, x2: x1 + w, y1: r.cy + dy - 11, y2: r.cy + dy + 2 };
      if (b.x1 < m.l || b.x2 > W) continue;
      if (!f && !fits(b)) continue;
      placed.push(b);
      const t = el("text", { x: r.cx + dx, y: r.cy + dy, "text-anchor": anchor, class: `vname${f ? " focus" : ""}` }, svg);
      t.textContent = txt;
      break;
    }
  });

  // hover: nearest dot within 20px
  const ring = el("circle", { r: 9, class: "vring", visibility: "hidden" }, svg);
  const tip = document.createElement("div"); tip.className = "vtip"; tip.hidden = true; host.appendChild(tip);
  let hot = null;
  const line = (strong, rest) => { const d = document.createElement("div"); const b = document.createElement("b"); b.textContent = strong; d.append(b, document.createTextNode(" " + rest)); return d; };
  svg.addEventListener("pointermove", (e) => {
    const box = svg.getBoundingClientRect(), k = W / box.width;
    const px = (e.clientX - box.left) * k, py = (e.clientY - box.top) * k;
    let best = null, bd = 20 * k;
    for (const r of model.rows) { const d = Math.hypot(r.cx - px, r.cy - py); if (d < bd) { bd = d; best = r; } }
    hot = best;
    if (!best) { tip.hidden = true; ring.setAttribute("visibility", "hidden"); svg.style.cursor = ""; return; }
    svg.style.cursor = "pointer";
    ring.setAttribute("cx", best.cx); ring.setAttribute("cy", best.cy); ring.setAttribute("visibility", "visible");
    tip.textContent = "";
    const h = document.createElement("div"); h.className = "vtip-h"; h.textContent = `${best.p.name}, ${best.p.team}`;
    const diff = best.res >= 0 ? `${metric.f(best.res).replace(/^\+?/, "+")} vs expected` : `${metric.f(best.res)} vs expected`;
    tip.append(h, line(money(best.p.contract.capHit), "cap hit"), line(metric.f(best.y), metric.short), line(metric.f(best.exp), "expected for that cap hit"), line(diff.split(" ")[0], diff.split(" ").slice(1).join(" ")));
    tip.hidden = false;
    const tx = best.cx / k, ty = best.cy / k;
    tip.style.left = `${Math.min(tx + 14, box.width - tip.offsetWidth - 4)}px`;
    tip.style.top = `${Math.max(0, ty - tip.offsetHeight - 10)}px`;
  });
  svg.addEventListener("pointerleave", () => { tip.hidden = true; ring.setAttribute("visibility", "hidden"); hot = null; });
  svg.addEventListener("click", () => { if (hot) location.hash = `#/player/${encodeURIComponent(hot.p.id)}`; });
}

const valueLegend = `<div class="vlegend" aria-hidden="true">
  <span><i style="background:${pctColor(95)}"></i>More than expected for the money</span>
  <span><i style="background:${pctColor(50)}"></i>About as expected</span>
  <span><i style="background:${pctColor(5)}"></i>Less than expected</span>
  <span><i class="dash"></i>Expected output for each cap hit</span>
</div>`;

const vui = { group: "F", metric: "pts82", minGp: 10, team: "", find: "" };

function viewValue() {
  const kind = vui.group === "G" ? "G" : "S";
  if (!VALUE_METRICS[kind].some((m) => m.k === vui.metric)) vui.metric = VALUE_METRICS[kind][0].k;
  const model = valueModel(vui.group, vui.metric, vui.minGp);
  const mt = model.metric;
  const table = (rows, title) => `<section><h3>${title}</h3><div class="tablewrap"><table>
    <thead><tr><th></th><th class="l">Player</th><th class="l">Team</th><th>Cap hit</th><th>${esc(mt.short)}</th><th>Expected</th><th>Difference</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${pickBtn(r.p)}</td><td class="l name">${playerLink(r.p)}</td><td class="l">${r.p.team}</td><td class="num">${money(r.p.contract.capHit)}</td><td class="num">${mt.f(r.y)}</td><td class="num muted">${mt.f(r.exp)}</td><td class="num ${r.res >= 0 ? "hot" : "cold"}">${(r.res >= 0 ? "+" : "") + mt.f(r.res).replace(/^\+/, "")}</td></tr>`).join("")}</tbody></table></div></section>`;
  const ranked = [...model.rows].sort((a, b) => b.res - a.res);
  const pricey = model.rows.filter((r) => r.x >= 5).sort((a, b) => a.res - b.res);
  const slope = model.b;
  return `<h1 class="page-title" style="margin-bottom:.4rem">Contract value</h1>
  <p class="sub">How much each player produces for what he costs. Every dot is a player on a current contract. The dashed line shows what a typical ${GROUP_LABEL[vui.group][0]} produces at each cap hit, so dots above it are giving more than their money's worth.</p>
  <div class="controls">
    <div class="seg" role="group" aria-label="Position group">
      ${[["F", "Forwards"], ["D", "Defence"], ["G", "Goalies"]].map(([g, l]) => `<button type="button" data-vgroup="${g}" aria-pressed="${vui.group === g}">${l}</button>`).join("")}
    </div>
    <label>Performance measure<select id="vmetric">${VALUE_METRICS[kind].map((m) => `<option value="${m.k}"${m.k === vui.metric ? " selected" : ""}>${m.l}</option>`).join("")}</select></label>
    <label>Highlight team<select id="vteam"><option value="">None</option>${D.teams.map((t) => `<option value="${t.abbr}"${vui.team === t.abbr ? " selected" : ""}>${esc(t.name)}</option>`).join("")}</select></label>
    <label>Find player<input type="search" id="vfind" list="vplist" value="${esc(vui.find)}" placeholder="Name" autocomplete="off" /></label>
    <datalist id="vplist">${model.rows.map((r) => `<option value="${esc(r.p.name)}"></option>`).join("")}</datalist>
    <label>Min. games<input type="number" id="vmingp" min="1" max="82" value="${vui.minGp}" /></label>
  </div>
  ${valueLegend}
  <div class="vchart" id="vchart"></div>
  <p class="sub" style="margin-top:.6rem">${model.n} ${GROUP_LABEL[vui.group][1]} with ${vui.minGp}+ games. ${Math.abs(slope) * 10 < model.sd * 0.3
    ? `Cap hit barely predicts ${esc(mt.short)} here: higher-paid ${GROUP_LABEL[vui.group][1]} aren't reliably better.`
    : `On average, each extra $1M of cap hit buys ${mt.f(Math.abs(slope)).replace(/^\+/, "")} ${slope >= 0 ? "more" : "less"} ${esc(mt.short)}.`} Hover a dot for details; select it to open the player.</p>
  <div class="cols even">${table(ranked.slice(0, 10), "Most value for the money")}${table(pricey.slice(0, 10), "Least value, $5M+ contracts")}</div>`;
}

function bindValue() {
  const draw = () => {
    const model = valueModel(vui.group, vui.metric, vui.minGp);
    const q = vui.find.trim().toLowerCase();
    const focus = q ? model.rows.filter((r) => r.p.name.toLowerCase() === q || (q.length > 3 && r.p.name.toLowerCase().includes(q))).map((r) => r.p.id).slice(0, 5) : [];
    drawValueChart(document.getElementById("vchart"), model, { focus, team: vui.team });
  };
  document.querySelectorAll("[data-vgroup]").forEach((b) => b.onclick = () => { vui.group = b.dataset.vgroup; vui.minGp = VALUE_MIN_GP[vui.group]; render(); });
  document.getElementById("vmetric").onchange = (e) => { vui.metric = e.target.value; render(); };
  document.getElementById("vteam").onchange = (e) => { vui.team = e.target.value; draw(); };
  document.getElementById("vfind").oninput = (e) => { vui.find = e.target.value; draw(); };
  let t;
  document.getElementById("vmingp").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { vui.minGp = Math.max(1, +e.target.value || 1); render(); }, 300); };
  draw();
  onResize = draw;
}

// contract-value panel on a player's profile
function valuePanel(p) {
  if (!p.contract?.capHit) return "";
  return `<section><h2>Value for money</h2><div id="pvalue"></div></section>`;
}
function bindPlayerValue(p) {
  const host = document.getElementById("pvalue");
  if (!host) return;
  const g = p.posGroup, kind = g === "G" ? "G" : "S";
  const metric = VALUE_METRICS[kind][0];
  const model = valueModel(g, metric.k, VALUE_MIN_GP[g]);
  const me = model.byId.get(p.id);
  const name = p.name.split(" ").slice(-1)[0];
  let text;
  if (me) {
    const more = me.res >= 0;
    text = `At ${money(p.contract.capHit)}, a typical ${GROUP_LABEL[g][0]} produces about ${metric.f(me.exp).replace(/^\+/, "")} ${metric.short}. ${esc(name)} is at ${metric.f(me.y)}, <b class="${more ? "hot" : "cold"}">${metric.f(Math.abs(me.res)).replace(/^\+/, "")} ${more ? "more" : "less"} than expected</b>. That ranks ${ordinal(me.rank)} of ${model.n} ${GROUP_LABEL[g][1]} for value.`;
  } else {
    text = `${esc(name)} hasn't played enough games yet to be placed on the chart; he's compared once he reaches ${model.minGp} games.`;
  }
  host.innerHTML = `<p class="sub">${text}</p>${valueLegend}<div class="vchart" id="pvchart"></div>
    <p class="sub" style="margin-top:.5rem">Compared with ${model.n} ${GROUP_LABEL[g][1]} on current contracts. <a href="#/value" data-vjump="${g}">Explore every contract</a></p>`;
  const draw = () => drawValueChart(document.getElementById("pvchart"), model, { focus: [p.id], compact: true });
  draw();
  onResize = draw;
  host.querySelector("[data-vjump]").onclick = () => { vui.group = g; vui.metric = metric.k; vui.minGp = VALUE_MIN_GP[g]; vui.team = ""; vui.find = p.name; };
}

// ---------------------------------------------------------------- teams
function viewTeams() {
  const season = D.meta.season;
  const rows = D.teams.map((t) => ({ t, c: t.cap[season] || {} })).sort((a, b) => (b.c["Projected Cap Space"] ?? 0) - (a.c["Projected Cap Space"] ?? 0));
  return `<h1 style="font-size:var(--s4);margin-bottom:.4rem">Teams and cap space</h1>
  <p class="sub">Projected ${season} cap hit against the ${money(rows[0].c["NHL Cap Limit"])} ceiling, most space first. Select a team to see its roster and contracts.</p>
  <div class="caplist">${rows.map(({ t, c }) => {
    const used = c["Projected Cap Hit"], lim = c["NHL Cap Limit"], space = c["Projected Cap Space"];
    const w = lim ? Math.min(100, (used / lim) * 100) : 0;
    return `<a class="caprow" href="#/team/${t.abbr}"><span class="tname">${logoMark(t.abbr)}${esc(t.name)}</span><span class="capbar" role="img" aria-label="${Math.round(w)}% of cap used"><span class="${space < 0 ? "over" : ""}" style="width:${w}%"></span></span><span class="space${space < 0 ? " neg" : ""}">${money(Math.abs(space))}${space < 0 ? " over" : " free"}</span></a>`;
  }).join("")}</div>`;
}

// Team colours for the header strip: bg = strip background, fg = its text, accent = the rule under it
const TEAM_COLORS = {
  ANA: { bg: "#000000", fg: "#ffffff", accent: "#F47A38" }, BOS: { bg: "#000000", fg: "#ffffff", accent: "#FFB81C" },
  BUF: { bg: "#003087", fg: "#ffffff", accent: "#FFB81C" }, CGY: { bg: "#C8102E", fg: "#ffffff", accent: "#F1BE48" },
  CAR: { bg: "#CE1126", fg: "#ffffff", accent: "#000000" }, CHI: { bg: "#CF0A2C", fg: "#ffffff", accent: "#000000" },
  COL: { bg: "#6F263D", fg: "#ffffff", accent: "#236192" }, CBJ: { bg: "#002654", fg: "#ffffff", accent: "#CE1126" },
  DAL: { bg: "#006847", fg: "#ffffff", accent: "#8F8F8C" }, DET: { bg: "#CE1126", fg: "#ffffff", accent: "#ffffff" },
  EDM: { bg: "#041E42", fg: "#ffffff", accent: "#FF4C00" }, FLA: { bg: "#041E42", fg: "#ffffff", accent: "#C8102E" },
  LAK: { bg: "#111111", fg: "#ffffff", accent: "#A2AAAD" }, MIN: { bg: "#154734", fg: "#ffffff", accent: "#A6192E" },
  MTL: { bg: "#AF1E2D", fg: "#ffffff", accent: "#192168" }, NSH: { bg: "#FFB81C", fg: "#041E42", accent: "#041E42" },
  NJD: { bg: "#CE1126", fg: "#ffffff", accent: "#000000" }, NYI: { bg: "#00539B", fg: "#ffffff", accent: "#F47D30" },
  NYR: { bg: "#0038A8", fg: "#ffffff", accent: "#CE1126" }, OTT: { bg: "#000000", fg: "#ffffff", accent: "#C52032" },
  PHI: { bg: "#F74902", fg: "#000000", accent: "#000000" }, PIT: { bg: "#000000", fg: "#ffffff", accent: "#FCB514" },
  SJS: { bg: "#006D75", fg: "#ffffff", accent: "#EA7200" }, SEA: { bg: "#001628", fg: "#ffffff", accent: "#99D9D9" },
  STL: { bg: "#002F87", fg: "#ffffff", accent: "#FCB514" }, TBL: { bg: "#002868", fg: "#ffffff", accent: "#ffffff" },
  TOR: { bg: "#00205B", fg: "#ffffff", accent: "#ffffff" }, UTA: { bg: "#010101", fg: "#ffffff", accent: "#6CACE4" },
  VAN: { bg: "#00205B", fg: "#ffffff", accent: "#00843D" }, VEG: { bg: "#333F48", fg: "#ffffff", accent: "#B4975A" },
  WSH: { bg: "#041E42", fg: "#ffffff", accent: "#C8102E" }, WPG: { bg: "#041E42", fg: "#ffffff", accent: "#AC162C" },
};
const NHL_LOGO_CODE = { VEG: "VGK" };
const teamLogo = (abbr) => `https://assets.nhle.com/logos/nhl/svg/${NHL_LOGO_CODE[abbr] || abbr}_light.svg`;
// Team logo; if the image can't load, the span shows a badge in team colours with the team code
function logoMark(abbr, cls = "tmark") {
  const tc = TEAM_COLORS[abbr] || { bg: "#1A1F24", fg: "#ffffff" };
  return `<span class="${cls}" data-abbr="${esc(abbr)}" style="--tb:${tc.bg};--tf:${tc.fg}"><img src="${teamLogo(abbr)}" alt="" loading="lazy" onerror="this.parentNode.classList.add('nologo');this.remove()" /></span>`;
}

function applyTeamTheme(abbr) {
  const c = TEAM_COLORS[abbr], s = document.documentElement.style;
  if (c) { s.setProperty("--strip-bg", c.bg); s.setProperty("--strip-fg", c.fg); s.setProperty("--strip-accent", c.accent); }
  else ["--strip-bg", "--strip-fg", "--strip-accent"].forEach((k) => s.removeProperty(k));
}

function viewTeam(abbr) {
  const t = D.teams.find((x) => x.abbr === abbr);
  if (!t) return `<p class="empty">No team with that code. <a href="#/teams">See all teams</a></p>`;
  const hero = `<div class="team-hero">${logoMark(abbr, "tmark tlogo")}<h1>${esc(t.name)}</h1></div>`;
  const seasons = Object.keys(t.cap);
  const keys = ["NHL Cap Limit", "Projected Cap Hit", "Projected Cap Space", "LTIR Pool", "Deadline Cap Space"];
  const roster = t.roster.map((id) => D.byId.get(id)).filter(Boolean).sort((a, b) => (b.contract?.capHit || 0) - (a.contract?.capHit || 0));
  return `${hero}
  <section><h2>Cap outlook</h2><div class="tablewrap"><table><thead><tr><th class="l"></th>${seasons.map((s) => `<th>${s}</th>`).join("")}</tr></thead><tbody>
    ${keys.map((k) => `<tr><td class="l">${k.replace("NHL ", "")}</td>${seasons.map((s) => { const v = t.cap[s][k]; return `<td class="num${k.includes("Space") && v < 0 ? " cold" : ""}">${money(v)}</td>`; }).join("")}</tr>`).join("")}
  </tbody></table></div>${t.source ? `<p class="sub" style="margin-top:.5rem"><a href="${esc(t.source)}" target="_blank" rel="noopener">Full cap table on PuckPedia</a></p>` : ""}</section>
  <section><h2>Players this season</h2><p class="sub">Everyone who has played for ${esc(t.name)} through ${D.meta.statsThrough}, by cap hit.</p>
  <div class="tablewrap"><table><thead><tr><th></th><th class="l">Player</th><th class="l">Pos</th><th>Age</th><th>GP</th><th>Points</th><th>Cap hit</th><th>Expires</th><th class="l">Status</th></tr></thead><tbody>
  ${roster.map((p) => `<tr><td>${pickBtn(p)}</td><td class="l name">${playerLink(p)}</td><td class="l">${esc(p.pos)}</td><td>${p.age}</td><td>${p.gp}</td><td class="num">${p.posGroup === "G" ? `<span class="muted">${svp(p.svPct)} SV%</span>` : p.pts}</td><td class="num">${money(p.contract?.capHit)}</td><td>${p.contract?.expiry ?? "–"}</td><td class="l">${esc(p.contract?.faType || "–")}</td></tr>`).join("")}
  </tbody></table></div></section>`;
}

// ---------------------------------------------------------------- EDGE
function viewEdge() {
  const extra = {
    maxSpeed: (r) => `${r.bursts22} burst${r.bursts22 === 1 ? "" : "s"} over 22 mph`,
    hardestShot: (r) => `${r.shots90to100 + r.shots100} shots over 90 mph`,
    distance: (r) => `${r.per60} mi per 60`,
    shotsOnGoal: (r) => `${r.highDanger} from high danger`,
    ozTime: (r) => `${r.dz}% in defensive zone`,
  };
  return `<h1 style="font-size:var(--s4);margin-bottom:.4rem">NHL EDGE tracking</h1>
  <p class="sub">League leaders from puck and player tracking, ${D.meta.season} season. Select a name for the full scouting profile.</p>
  <div class="boards">${Object.entries(D.edge.boards).map(([k, b]) => `<section class="board"><h2>${esc(b.label)}</h2><ol>
    ${b.rows.map((r) => `<li><span class="rk">${r.rank}</span><span>${r.id ? `<a href="#/player/${encodeURIComponent(r.id)}">${esc(r.name)}</a>` : esc(r.name)} <span class="muted">${r.team}</span><small>${extra[k](r)}</small></span><span class="v">${r.value}</span></li>`).join("")}
  </ol></section>`).join("")}</div>`;
}

// ---------------------------------------------------------------- router
function render() {
  const h = location.hash.replace(/^#\/?/, "");
  const [route, param] = [h.split("/")[0], h.split("/").slice(1).join("/")];
  const view = document.getElementById("view");
  let html, bind;
  switch (route) {
    case "player": html = viewPlayer(decodeURIComponent(param)); bind = () => { const p = D.byId.get(decodeURIComponent(param)); if (p) bindPlayerValue(p); }; break;
    case "value": html = viewValue(); bind = bindValue; break;
    case "compare": html = viewCompare(h.includes("/") ? param : undefined); bind = bindCompare; break;
    case "teams": html = viewTeams(); break;
    case "team": html = viewTeam(param); break;
    case "edge": html = viewEdge(); break;
    default: html = viewPlayers(); bind = bindPlayers;
  }
  onResize = null;
  applyTeamTheme(route === "team" ? param : null);
  view.innerHTML = html;
  if (bind) bind();
  const nav = route === "player" || route === "" ? "players" : route === "team" ? "teams" : route;
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === nav));
  renderTray();
}

document.addEventListener("click", (e) => {
  const pick = e.target.closest("[data-pick]");
  if (pick) {
    toggleCompare(pick.dataset.pick);
    if (pick.dataset.label) pick.textContent = compare.includes(pick.dataset.pick) ? "Remove from comparison" : "Add to comparison";
    return;
  }
  const un = e.target.closest("[data-unpick]");
  if (un) { toggleCompare(un.dataset.unpick); if (location.hash.startsWith("#/compare")) render(); }
});

let onResize = null, resizeT;
window.addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => onResize && onResize(), 150); });

let lastRoute = null;
window.addEventListener("hashchange", () => {
  const r = location.hash.split("/")[1] || "";
  render();
  if (r !== lastRoute) { window.scrollTo(0, 0); document.getElementById("view").focus({ preventScroll: true }); }
  lastRoute = r;
});

async function boot() {
  try {
    const get = (f) => fetch(`data/${f}.json${BUILD && BUILD !== "dev" ? `?v=${BUILD}` : ""}`).then((r) => { if (!r.ok) throw new Error(`${f}.json: ${r.status}`); return r.json(); });
    [D.skaters, D.goalies, D.teams, D.edge, D.meta] = await Promise.all(["skaters", "goalies", "teams", "edge", "meta"].map(get));
  } catch (err) {
    document.getElementById("view").innerHTML = `<p class="note">The player data didn't load (${esc(err.message)}). Serve the app folder over HTTP, for example <code>python3 -m http.server -d app</code>, and reload.</p>`;
    return;
  }
  [...D.skaters, ...D.goalies].forEach((p) => D.byId.set(p.id, p));
  compare = store.get().filter((id) => D.byId.has(id));
  document.getElementById("asof").textContent = `${D.meta.season} season, stats through ${new Date(D.meta.statsThrough + "T12:00").toLocaleDateString("en", { month: "short", day: "numeric" })}`;
  render();
}
boot();
