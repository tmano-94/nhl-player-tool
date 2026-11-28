/* NHL Scout — static single-page app. No dependencies; data comes from ./data/*.json */
"use strict";

const D = { skaters: [], goalies: [], teams: [], edge: null, meta: null, byId: new Map() };
const MAX_COMPARE = 3;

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
  if (Math.abs(v) >= 1e6) return `$${parseFloat((v / 1e6).toFixed(2))}M`;
  return `$${Math.round(v / 1e3)}K`;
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
      <div class="line">${esc(teamName(p.team))}${p.teams.length > 1 ? ` <span class="muted">(also ${esc(p.teams.slice(0, -1).join(", "))})</span>` : ""}. ${posLabel(p)}, age ${p.age}.</div>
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
  <section><h2>Contract</h2>${contractBlock(p)}</section>`;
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
      <h2>${playerLink(p)}</h2>
      <div class="line">${p.team}, ${esc(p.pos)}, age ${p.age}, ${p.gp} GP</div>
      <button type="button" class="x" data-unpick="${esc(p.id)}">Remove</button>
    </div>`);
  const header = n === 2 ? `<div class="vs n2">${who[0]}<div class="mark" aria-hidden="true">vs</div>${who[1]}</div>` : `<div class="vs n3">${who.join("")}</div>`;

  const best = (k) => {
    const vals = ps.map((p) => p.pct?.[k]).filter(isNum);
    return vals.length ? Math.max(...vals) : null;
  };
  const side = (p, k, cls, b) => {
    const pct = p.pct?.[k];
    const has = isNum(pct);
    return `<div class="fo-side ${cls}${has && pct === b && ps.filter((q) => q.pct?.[k] === b).length === 1 ? " win" : ""}">
      <div class="fo-track"><span class="fo-bar" style="width:${has ? pct : 0}%;background:${has ? pctColor(pct) : "transparent"}"></span></div>
      <span class="t"><b>${has ? pct : "–"}</b> <span class="raw">${M[k].f(p[k])}</span></span></div>`;
  };
  const rows = groups.map(([title, keys]) => `<div class="fo-group">${title}</div>` + keys.map((k) => {
    const b = best(k);
    const lab = `<div class="fo-lab">${esc(M[k].l)}${M[k].d ? `<small>${esc(M[k].d)}</small>` : ""}</div>`;
    return n === 2
      ? `<div class="fo-row">${side(ps[0], k, "left", b)}${lab}${side(ps[1], k, "", b)}</div>`
      : `<div class="fo-row n3">${lab}${ps.map((p) => side(p, k, "", b)).join("")}</div>`;
  }).join("")).join("");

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

  return `<h1 style="font-size:var(--s4);margin-bottom:1rem">Compare players</h1>${picker}${header}
    <section><div class="faceoff n${n}">${rows}</div>
    <p class="sub" style="margin-top:.6rem">Bars show percentile within position group; blue is above league average, red is below. The raw value sits beside each percentile, and the leader in each row is highlighted.</p></section>
    <section><h2>Contract and production</h2>${ctable}</section>`;
}

function bindCompare() {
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

// ---------------------------------------------------------------- teams
function viewTeams() {
  const season = D.meta.season;
  const rows = D.teams.map((t) => ({ t, c: t.cap[season] || {} })).sort((a, b) => (b.c["Projected Cap Space"] ?? 0) - (a.c["Projected Cap Space"] ?? 0));
  return `<h1 style="font-size:var(--s4);margin-bottom:.4rem">Teams and cap space</h1>
  <p class="sub">Projected ${season} cap hit against the ${money(rows[0].c["NHL Cap Limit"])} ceiling, most space first. Select a team to see its roster and contracts.</p>
  <div class="caplist">${rows.map(({ t, c }) => {
    const used = c["Projected Cap Hit"], lim = c["NHL Cap Limit"], space = c["Projected Cap Space"];
    const w = lim ? Math.min(100, (used / lim) * 100) : 0;
    return `<a class="caprow" href="#/team/${t.abbr}"><span>${esc(t.name)}</span><span class="capbar" role="img" aria-label="${Math.round(w)}% of cap used"><span class="${space < 0 ? "over" : ""}" style="width:${w}%"></span></span><span class="space${space < 0 ? " neg" : ""}">${money(Math.abs(space))}${space < 0 ? " over" : " free"}</span></a>`;
  }).join("")}</div>`;
}

function viewTeam(abbr) {
  const t = D.teams.find((x) => x.abbr === abbr);
  if (!t) return `<p class="empty">No team with that code. <a href="#/teams">See all teams</a></p>`;
  const seasons = Object.keys(t.cap);
  const keys = ["NHL Cap Limit", "Projected Cap Hit", "Projected Cap Space", "LTIR Pool", "Deadline Cap Space"];
  const roster = t.roster.map((id) => D.byId.get(id)).filter(Boolean).sort((a, b) => (b.contract?.capHit || 0) - (a.contract?.capHit || 0));
  return `<h1 style="font-size:var(--s4);margin-bottom:1rem">${esc(t.name)}</h1>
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
    case "player": html = viewPlayer(decodeURIComponent(param)); break;
    case "compare": html = viewCompare(h.includes("/") ? param : undefined); bind = bindCompare; break;
    case "teams": html = viewTeams(); break;
    case "team": html = viewTeam(param); break;
    case "edge": html = viewEdge(); break;
    default: html = viewPlayers(); bind = bindPlayers;
  }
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

let lastRoute = null;
window.addEventListener("hashchange", () => {
  const r = location.hash.split("/")[1] || "";
  render();
  if (r !== lastRoute) { window.scrollTo(0, 0); document.getElementById("view").focus({ preventScroll: true }); }
  lastRoute = r;
});

async function boot() {
  try {
    const get = (f) => fetch(`data/${f}.json`).then((r) => { if (!r.ok) throw new Error(`${f}.json: ${r.status}`); return r.json(); });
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
