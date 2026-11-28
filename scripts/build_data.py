#!/usr/bin/env python3
"""Merge the raw Hockey Reference, NHL EDGE and PuckPedia exports into app-ready JSON.

Usage:  python3 scripts/build_data.py
Reads:  data/raw/**
Writes: app/data/{skaters,goalies,teams,edge,meta}.json
"""
import csv
import json
import re
import unicodedata
from collections import defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "app" / "data"
HR = RAW / "hockey-reference"
EDGE = RAW / "nhl-edge"
SEASON = "2026-27"
STATS_THROUGH = "2026-11-23"
MIN_GP_PERCENTILE = 8  # players need this many games to get scouting percentiles

TEAMS = {
    "ANA": "Anaheim Ducks", "BOS": "Boston Bruins", "BUF": "Buffalo Sabres", "CGY": "Calgary Flames",
    "CAR": "Carolina Hurricanes", "CHI": "Chicago Blackhawks", "COL": "Colorado Avalanche",
    "CBJ": "Columbus Blue Jackets", "DAL": "Dallas Stars", "DET": "Detroit Red Wings",
    "EDM": "Edmonton Oilers", "FLA": "Florida Panthers", "LAK": "Los Angeles Kings",
    "MIN": "Minnesota Wild", "MTL": "Montreal Canadiens", "NSH": "Nashville Predators",
    "NJD": "New Jersey Devils", "NYI": "New York Islanders", "NYR": "New York Rangers",
    "OTT": "Ottawa Senators", "PHI": "Philadelphia Flyers", "PIT": "Pittsburgh Penguins",
    "SJS": "San Jose Sharks", "SEA": "Seattle Kraken", "STL": "St. Louis Blues",
    "TBL": "Tampa Bay Lightning", "TOR": "Toronto Maple Leafs", "UTA": "Utah Mammoth",
    "VAN": "Vancouver Canucks", "VEG": "Vegas Golden Knights", "WSH": "Washington Capitals",
    "WPG": "Winnipeg Jets",
}
NAME_TO_ABBR = {v: k for k, v in TEAMS.items()}
# NHL EDGE uses different abbreviations for a couple of clubs
EDGE_ABBR = {"VGK": "VEG", "LA": "LAK", "NJ": "NJD", "SJ": "SJS", "TB": "TBL"}


# Hockey Reference name -> PuckPedia name, where the two sites spell a player differently
NAME_ALIASES = {
    "Alexey Toropchenko": "Alexei Toropchenko", "Anton Silayev": "Anton Silaev",
    "Arsenii Sergeev": "Arseni Sergeyev", "Artem Duda": "Artyom Duda", "Artem Zub": "Artyom Zub",
    "Benoit-Olivier Groulx": "Bo Groulx", "Chris Tanev": "Christopher Tanev",
    "Daniel Vladař": "Dan Vladar", "Danil But": "Daniil But", "Danil Zhilkin": "Danny Zhilkin",
    "Dmitriy Simashev": "Dmitri Simashev", "Emil Martinsen Lilleberg": "Emil Lilleberg",
    "Fedor Svechkov": "Fyodor Svechkov", "Gabriel Perreault": "Gabe Perreault",
    "J.J. Moser": "Janis Jérôme Moser", "JJ Peterka": "John-Jason Peterka",
    "Joe Veleno": "Joseph Veleno", "Maksim Shabanov": "Maxim Shabanov",
    "Matt Murray": "Matthew Murray", "Matthew Coronato": "Matt Coronato",
    "Matty Beniers": "Matthew Beniers", "Michael Anderson": "Mikey Anderson",
    "William Cuylle": "Will Cuylle", "Zachary Bolduc": "Zack Bolduc",
}


# ---------------------------------------------------------------- helpers
def norm_name(s):
    s = s.translate(str.maketrans({"ø": "o", "Ø": "O", "æ": "ae", "đ": "d", "ł": "l"}))
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    s = s.lower().replace(".", "").replace("'", "").replace("-", " ")
    return re.sub(r"\s+", " ", s).strip()


def num(v):
    if v is None:
        return None
    v = str(v).strip()
    if v == "":
        return None
    if re.fullmatch(r"-?\d+:\d{2}", v):  # mm:ss -> minutes as float
        m, s = v.split(":")
        sign = -1 if m.startswith("-") else 1
        return round(sign * (abs(int(m)) + int(s) / 60), 3)
    try:
        f = float(v)
        return int(f) if f.is_integer() and "." not in v else f
    except ValueError:
        return v


def read_hr(path):
    """Hockey Reference exports have a group-header row above the real header; the
    last column ('-9999') is the player id. Returns rows as lists with the header."""
    with open(path, encoding="utf-8-sig", newline="") as f:
        rows = [r for r in csv.reader(f) if any(c.strip() for c in r)]
    hdr_i = next(i for i, r in enumerate(rows) if r and r[0] == "Rk")
    header = rows[hdr_i]
    data = [r for r in rows[hdr_i + 1:] if r and r[0].strip().isdigit()]
    return header, data


def by_id_preferring_total(header, data, team_col):
    """Traded players have a '2TM' total row plus one row per team. Keep the total row,
    and remember the individual teams (in file order, latest is usually last)."""
    out, teams = {}, defaultdict(list)
    for r in data:
        pid = r[-1]
        tm = r[team_col]
        if re.fullmatch(r"\dTM", tm):
            out[pid] = r
        else:
            teams[pid].append(tm)
            out.setdefault(pid, r)
    return out, teams


def round_or_none(x, nd=2):
    return None if x is None else round(x, nd)


def per60(count, minutes):
    if count is None or not minutes:
        return None
    return round(count / minutes * 60, 2)


def pos_group(pos):
    if pos == "G":
        return "G"
    if pos == "D":
        return "D"
    return "F"


# ---------------------------------------------------------------- Hockey Reference
def load_skaters():
    h, d = read_hr(HR / "HReferencePlayerStats11-23.csv")
    base, teams = by_id_preferring_total(h, d, h.index("Team"))
    col = {c: i for i, c in enumerate(h)}

    skaters = {}
    for pid, r in base.items():
        if r[col["Pos"]] == "G":
            continue
        g = lambda c: num(r[col[c]])
        team_list = teams.get(pid) or [r[col["Team"]]]
        toi = g("TOI")
        gp = g("GP") or 0
        p = {
            "id": pid,
            "name": r[col["Player"]],
            "age": g("Age"),
            "team": team_list[-1],          # current team = last listed
            "teams": team_list,
            "pos": r[col["Pos"]],
            "posGroup": pos_group(r[col["Pos"]]),
            "gp": gp,
            "g": g("G"), "a": g("A"), "pts": g("PTS"), "pm": g("+/-"), "pim": g("PIM"),
            "evg": g("EVG"), "ppg": g("PPG"), "shg": g("SHG"), "gwg": g("GWG"),
            "eva": g("EV"), "ppa": g("PP"), "sha": g("SH"),
            "sog": g("SOG"), "shPct": g("SPCT"), "tsa": g("TSA"),
            "toi": toi, "atoi": g("ATOI"),
            "fow": g("FOW"), "fol": g("FOL"), "foPct": g("FO%"),
            "blk": g("BLK"), "hit": g("HIT"), "take": g("TAKE"), "give": g("GIVE"),
            "awards": r[col["Awards"]] or None,
        }
        # derived rates (all situations)
        p["ptsPerGp"] = round(p["pts"] / gp, 2) if gp else None
        p["gPer60"] = per60(p["g"], toi)
        p["aPer60"] = per60(p["a"], toi)
        p["ptsPer60"] = per60(p["pts"], toi)
        p["sogPer60"] = per60(p["sog"], toi)
        p["hitPer60"] = per60(p["hit"], toi)
        p["blkPer60"] = per60(p["blk"], toi)
        p["takePer60"] = per60(p["take"], toi)
        p["givePer60"] = per60(p["give"], toi)
        p["ppPts"] = (p["ppg"] or 0) + (p["ppa"] or 0)
        skaters[pid] = p
    return skaters


def merge_advanced(skaters):
    h, d = read_hr(HR / "HReferenceAdvanced11-23.csv")
    rows, _ = by_id_preferring_total(h, d, h.index("Tm"))
    col = {c: i for i, c in enumerate(h)}
    for pid, r in rows.items():
        p = skaters.get(pid)
        if not p:
            continue
        g = lambda c: num(r[col[c]])
        p.update({
            "cf": g("CF"), "ca": g("CA"), "cfPct": g("CF%"), "cfRel": g("CF% rel"),
            "ff": g("FF"), "fa": g("FA"), "ffPct": g("FF%"), "ffRel": g("FF% rel"),
            "oiShPct": g("oiSH%"), "oiSvPct": g("oiSV%"), "pdo": g("PDO"),
            "ozsPct": g("oZS%"), "dzsPct": g("dZS%"),
            "evToi": g("TOI(EV)"), "tk": g("TK"), "gv": g("GV"), "ePm": g("E+/-"),
            "sAtt": g("SAtt."), "thruPct": g("Thru%"),
        })


def merge_misc(skaters):
    h, d = read_hr(HR / "HReferencePlayersMisc11-23.csv")
    rows, _ = by_id_preferring_total(h, d, h.index("Team"))
    col = {c: i for i, c in enumerate(h)}
    # In this file G/A/PTS are era-*adjusted* totals.
    for pid, r in rows.items():
        p = skaters.get(pid)
        if not p:
            continue
        g = lambda c: num(r[col[c]])
        p.update({
            "adjG": g("G"), "adjA": g("A"), "adjPts": g("PTS"), "gc": g("GC"),
            "tgf": g("TGF"), "pgf": g("PGF"), "tga": g("TGA"), "pga": g("PGA"),
            "ops": g("OPS"), "dps": g("DPS"), "ps": g("PS"),
            "soAtt": g("Att"), "soMade": g("Made"),
            "xgf": g("xGF"), "xga": g("xGA"),
        })
        if p.get("xgf") is not None and p.get("xga") is not None and (p["xgf"] + p["xga"]) > 0:
            p["xgfPct"] = round(p["xgf"] / (p["xgf"] + p["xga"]) * 100, 1)
        p["psPer82"] = round(p["ps"] / p["gp"] * 82, 1) if p.get("ps") is not None and p["gp"] else None


def merge_toi(skaters):
    """TOI file: columns are positional (EV / PP / SH blocks repeat the same names)."""
    h, d = read_hr(HR / "HReferencePlayersTOI11-23.csv")
    # Rk,Player,Tm,Pos,Shift,GP,,TOI,CF% Rel,GF/60,GA/60,,TOI,CF% Rel,GF/60,GA/60,,TOI,CF% Rel,GF/60,GA/60,id
    rows, _ = by_id_preferring_total(h, d, 2)
    blocks = {"ev": 7, "pp": 12, "sh": 17}
    for pid, r in rows.items():
        p = skaters.get(pid)
        if not p:
            continue
        p["shiftLen"] = num(r[4])
        for k, i in blocks.items():
            p[f"{k}ToiGp"] = num(r[i])
            p[f"{k}CfRel"] = num(r[i + 1])
            p[f"{k}Gf60"] = num(r[i + 2])
            p[f"{k}Ga60"] = num(r[i + 3])


def load_goalies():
    h, d = read_hr(HR / "HReferenceGoalies11-23.csv")
    rows, teams = by_id_preferring_total(h, d, h.index("Team"))
    col = {c: i for i, c in enumerate(h)}
    goalies = {}
    for pid, r in rows.items():
        g = lambda c: num(r[col[c]])
        team_list = teams.get(pid) or [r[col["Team"]]]
        goalies[pid] = {
            "id": pid, "name": r[col["Player"]], "age": g("Age"),
            "team": team_list[-1], "teams": team_list, "pos": "G", "posGroup": "G",
            "gp": g("GP"), "gs": g("GS"), "w": g("W"), "l": g("L"), "otl": g("T/O"),
            "ga": g("GA"), "sa": g("Shots"), "sv": g("SV"), "svPct": g("SV%"), "gaa": g("GAA"),
            "so": g("SO"), "min": g("MIN"), "qs": g("QS"), "qsPct": g("QS%"), "rbs": g("RBS"),
            "gaPctMinus": g("GA%-"), "gsaa": g("GSAA"), "gps": g("GPS"),
            "g": g("G"), "a": g("A"), "pts": g("PTS"), "pim": g("PIM"),
            "awards": r[col["Awards"]] or None,
        }
        gl = goalies[pid]
        gl["gsaaPer60"] = round(gl["gsaa"] / gl["min"] * 60, 3) if gl.get("gsaa") is not None and gl.get("min") else None
    return goalies


# ---------------------------------------------------------------- PuckPedia contracts
def load_contracts():
    raw = json.loads((RAW / "puckpedia" / "contracts_2026-27.json").read_text())
    by_name = defaultdict(list)
    for c in raw["contracts"]:
        c = dict(c)
        c["teamAbbr"] = NAME_TO_ABBR.get(c["team"])
        pos = c.get("position") or ""
        c["posClean"] = pos if re.fullmatch(r"[A-Z,]+", pos) else None
        by_name[norm_name(c["name"])].append(c)
    return raw, by_name


def contract_group(c):
    pos = c.get("posClean") or ""
    if not pos:
        return None  # goalies (and a few malformed rows) carry no position on PuckPedia
    first = pos.split(",")[0]
    return "D" if first in ("D", "LD", "RD") else "F"


def slim_contract(c):
    return {
        "team": c["teamAbbr"], "capHit": c["cap_hit"], "aav": c["aav"],
        "expiry": c["expiry_year"], "faType": (c["free_agent_type"] or "").replace("G roup", "Group") or None,
        "yearsLeft": c["years_remaining"], "pos": c["posClean"], "slug": c["slug"],
        "future": [{"season": f["season"], "capHit": f["cap_hit"], "salary": f["salary"],
                    "signingBonus": f["signing_bonus"], "perfBonus": f["performance_bonus"]}
                   for f in c["future"]],
        "clauses": sorted({(cl["season"], cl["type"]) for cl in c["clauses"]}),
        "url": f"https://puckpedia.com/player/{c['slug']}",
    }


def attach_contracts(players, by_name, stats):
    for p in players.values():
        cands = by_name.get(norm_name(NAME_ALIASES.get(p["name"], p["name"])), [])
        if not cands:
            stats["unmatched"].append(p["name"])
            continue
        active = [c for c in cands if c["expiry_year"]]          # real contracts
        retained = [c for c in cands if not c["expiry_year"]]    # retained/dead-cap rows
        if len(active) > 1:
            grp = p["posGroup"]
            same = [c for c in active if contract_group(c) in (grp, None)] or active
            same.sort(key=lambda c: (c["teamAbbr"] != p["team"], abs((c["age"] or 0) - (p["age"] or 0))))
            active = same[:1]
        if active:
            p["contract"] = slim_contract(active[0])
            stats["matched"] += 1
        else:
            stats["unmatched"].append(p["name"])
        if retained:
            p["retained"] = [{"team": c["teamAbbr"], "capHit": c["cap_hit"]} for c in retained]


# ---------------------------------------------------------------- NHL EDGE
def edge_player(e):
    pl = e["player"]
    abbr = pl["team"]["abbrev"]
    return {
        "name": f'{pl["firstName"]["default"]} {pl["lastName"]["default"]}',
        "team": EDGE_ABBR.get(abbr, abbr), "pos": pl["position"],
        "nhlId": int(pl["slug"].rsplit("-", 1)[-1]), "headshot": pl["headshot"],
        "number": pl.get("sweaterNumber"),
    }


def load_edge():
    boards = {}
    spec = {
        "maxSpeed": ("NHL_EDGE_SkatingSpeed.json", "Top skating speed (mph)",
                     lambda e: round(e["maxSpeed"]["imperial"], 2),
                     lambda e: {"bursts22": e["burstsOver22"], "bursts20to22": e["bursts20To22"], "bursts18to20": e["bursts18To20"]}),
        "hardestShot": ("NHL_EDGE_ShotSpeed.json", "Hardest shot (mph)",
                        lambda e: round(e["hardestShot"]["imperial"], 2),
                        lambda e: {"shots100": e["shotAttemptsOver100"], "shots90to100": e["shotAttempts90To100"], "shots80to90": e["shotAttempts80To90"]}),
        "distance": ("NHL_EDGE_SkatingDistance.json", "Total distance skated (mi)",
                     lambda e: round(e["distanceTotal"]["imperial"], 2),
                     lambda e: {"per60": round(e["distancePer60"]["imperial"], 2), "maxGame": round(e["distanceMaxPerGame"]["imperial"], 2)}),
        "shotsOnGoal": ("NHL_EDGE_Skaters.json", "Shots on goal by location",
                        lambda e: e["all"],
                        lambda e: {"highDanger": e["highDanger"], "midRange": e["midRange"], "longRange": e["longRange"]}),
        "ozTime": ("NHL_EDGE_ZoneTime.json", "Offensive-zone time %",
                   lambda e: round(e["offensiveZoneTime"] * 100, 1),
                   lambda e: {"nz": round(e["neutralZoneTime"] * 100, 1), "dz": round(e["defensiveZoneTime"] * 100, 1)}),
    }
    for key, (fn, label, val, extra) in spec.items():
        rows = json.loads((EDGE / fn).read_text())
        boards[key] = {"label": label, "rows": [
            {**edge_player(e), "rank": i + 1, "value": val(e), **extra(e)} for i, e in enumerate(rows)]}

    d = json.loads((EDGE / "NHL_EDGE_McDavid_Detail.json").read_text())
    pl = d["player"]
    detail = {
        "nhlId": pl["id"], "name": f'{pl["firstName"]["default"]} {pl["lastName"]["default"]}',
        "headshot": pl["headshot"], "number": pl["sweaterNumber"], "shoots": pl["shootsCatches"],
        "birthDate": pl["birthDate"],
        "metrics": [
            {"label": "Top shot speed", "unit": "mph", "value": d["topShotSpeed"]["imperial"],
             "pct": d["topShotSpeed"]["percentile"], "avg": d["topShotSpeed"]["leagueAvg"]["imperial"]},
            {"label": "Top skating speed", "unit": "mph", "value": d["skatingSpeed"]["speedMax"]["imperial"],
             "pct": d["skatingSpeed"]["speedMax"]["percentile"], "avg": d["skatingSpeed"]["speedMax"]["leagueAvg"]["imperial"]},
            {"label": "Bursts over 20 mph", "unit": "", "value": d["skatingSpeed"]["burstsOver20"]["value"],
             "pct": d["skatingSpeed"]["burstsOver20"]["percentile"], "avg": d["skatingSpeed"]["burstsOver20"]["leagueAvg"].get("value")},
            {"label": "Total distance", "unit": "mi", "value": d["totalDistanceSkated"]["imperial"],
             "pct": d["totalDistanceSkated"]["percentile"], "avg": d["totalDistanceSkated"]["leagueAvg"]["imperial"]},
            {"label": "Max distance in a game", "unit": "mi", "value": d["distanceMaxGame"]["imperial"],
             "pct": d["distanceMaxGame"]["percentile"], "avg": d["distanceMaxGame"]["leagueAvg"]["imperial"]},
        ],
        "shotsByLocation": d["sogSummary"],
        "shotAreas": d["sogDetails"],
        "zoneTime": d["zoneTimeDetails"],
    }
    return boards, {str(detail["nhlId"]): detail}


def attach_edge(skaters, boards, details):
    idx = {(norm_name(p["name"]), p["team"]): p for p in skaters.values()}
    idx_name = defaultdict(list)
    for p in skaters.values():
        idx_name[norm_name(p["name"])].append(p)
    missing = []

    def find(row):
        p = idx.get((norm_name(row["name"]), row["team"]))
        if not p and len(idx_name.get(norm_name(row["name"]), [])) == 1:
            p = idx_name[norm_name(row["name"])][0]
        return p

    for key, b in boards.items():
        for row in b["rows"]:
            p = find(row)
            if not p:
                missing.append(row["name"])
                continue
            row["id"] = p["id"]
            p["nhlId"] = row["nhlId"]
            p["headshot"] = row["headshot"]
            p["number"] = row["number"]
            p.setdefault("edge", {})[key] = {"rank": row["rank"], "value": row["value"]}
    for nhl_id, det in details.items():
        p = find({"name": det["name"], "team": "EDM"})
        if p:
            det["id"] = p["id"]
            p["nhlId"] = det["nhlId"]
            p["headshot"] = det["headshot"]
            p["edgeDetail"] = True
    return missing


# ---------------------------------------------------------------- percentiles
SKATER_PCT_METRICS = [
    "ptsPer60", "gPer60", "aPer60", "sogPer60", "ptsPerGp", "shPct", "cfPct", "cfRel", "ffRel",
    "xgfPct", "ePm", "psPer82", "hitPer60", "blkPer60", "takePer60", "atoi", "ppPts", "foPct",
    "evGf60", "evGa60", "pdo", "capValue",
]
LOWER_IS_BETTER = {"evGa60", "givePer60"}
GOALIE_PCT_METRICS = ["svPct", "gaa", "gsaa", "gsaaPer60", "qsPct", "gps"]
GOALIE_LOWER = {"gaa"}


def percentile_rank(values, v, lower_better):
    if v is None or not values:
        return None
    below = sum(1 for x in values if (x > v if lower_better else x < v))
    equal = sum(1 for x in values if x == v)
    return round((below + 0.5 * equal) / len(values) * 100)


def add_percentiles(players, metrics, lower, groups, min_gp):
    for grp in groups:
        pool = [p for p in players.values() if p["posGroup"] == grp and (p.get("gp") or 0) >= min_gp]
        for m in metrics:
            vals = [p[m] for p in pool if isinstance(p.get(m), (int, float))]
            for p in pool:
                v = p.get(m)
                if isinstance(v, (int, float)):
                    p.setdefault("pct", {})[m] = percentile_rank(vals, v, m in lower)
        if grp == "F":
            # faceoff % only meaningful for players who take draws
            for p in pool:
                if (p.get("fow") or 0) + (p.get("fol") or 0) < 50 and "pct" in p:
                    p["pct"].pop("foPct", None)


def add_cap_value(players):
    """Points per $1M of cap hit, pace-adjusted to 82 GP. A crude 'bang for buck' measure."""
    for p in players.values():
        c = p.get("contract")
        if c and c.get("capHit") and p.get("gp"):
            pace = p["pts"] / p["gp"] * 82
            p["pts82"] = round(pace, 1)
            p["capValue"] = round(pace / (c["capHit"] / 1e6), 2)


# ---------------------------------------------------------------- teams
def build_teams(raw_contracts, skaters, goalies):
    caps = {NAME_TO_ABBR[c["team"]]: c for c in raw_contracts["caps"]}
    teams = []
    for abbr, name in sorted(TEAMS.items()):
        cap = caps.get(abbr, {})
        roster = [p["id"] for p in list(skaters.values()) + list(goalies.values()) if p["team"] == abbr]
        seasons = {k: v for k, v in cap.items() if re.fullmatch(r"\d{4}-\d{2}", k)}
        teams.append({"abbr": abbr, "name": name, "cap": seasons, "roster": roster,
                      "source": cap.get("source")})
    return teams


# ---------------------------------------------------------------- main
def main():
    OUT.mkdir(parents=True, exist_ok=True)
    skaters = load_skaters()
    merge_advanced(skaters)
    merge_misc(skaters)
    merge_toi(skaters)
    goalies = load_goalies()

    raw_contracts, by_name = load_contracts()
    cstats = {"matched": 0, "unmatched": []}
    attach_contracts(skaters, by_name, cstats)
    attach_contracts(goalies, by_name, cstats)
    add_cap_value(skaters)

    boards, details = load_edge()
    edge_missing = attach_edge(skaters, boards, details)

    add_percentiles(skaters, SKATER_PCT_METRICS, LOWER_IS_BETTER, ["F", "D"], MIN_GP_PERCENTILE)
    add_percentiles(goalies, GOALIE_PCT_METRICS, GOALIE_LOWER, ["G"], 5)

    teams = build_teams(raw_contracts, skaters, goalies)

    def dump(name, obj):
        (OUT / name).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))

    dump("skaters.json", sorted(skaters.values(), key=lambda p: -(p["pts"] or 0)))
    dump("goalies.json", sorted(goalies.values(), key=lambda p: -(p["gp"] or 0)))
    dump("teams.json", teams)
    dump("edge.json", {"boards": boards, "details": details})
    meta = {
        "season": SEASON, "statsThrough": STATS_THROUGH, "built": date.today().isoformat(),
        "minGpPercentile": MIN_GP_PERCENTILE,
        "counts": {"skaters": len(skaters), "goalies": len(goalies), "contractsMatched": cstats["matched"]},
        "unmatchedContracts": sorted(set(cstats["unmatched"])),
        "edgeUnmatched": sorted(set(edge_missing)),
    }
    dump("meta.json", meta)
    print(json.dumps({k: v for k, v in meta.items() if k != "unmatchedContracts"}, indent=1))
    print(f"players without a contract match: {len(meta['unmatchedContracts'])}")


if __name__ == "__main__":
    main()
