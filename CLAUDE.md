# NHL Player Tool — notes for Claude Code

An interactive NHL scouting web app: player stats, advanced stats, NHL EDGE tracking, contracts, and player comparisons. Deployed to GitHub Pages from `app/`.

## How the project works

- `data/raw/` holds source exports as received (Hockey Reference CSVs, NHL EDGE JSONs, PuckPedia contracts). Don't hand-edit them; replace them with new exports.
- `scripts/build_data.py` merges the raw data into `app/data/*.json` (skaters, goalies, teams, edge, meta). Python standard library only.
- `app/` is a static, dependency-free site: `index.html`, `styles.css`, `app.js` (vanilla JS, hash routing). No build step, no npm packages.
- Contract value (`#/value` and the profile panel): `valueModel()` fits a least-squares line of performance on cap hit per position group; distance above/below the line is value. Chart is hand-built SVG in `drawValueChart()`.
- `.github/workflows/pages.yml` re-runs the data build and publishes `app/` on every push to `main`.

## Commands

```bash
python3 scripts/build_data.py          # rebuild app/data from data/raw
python3 -m http.server -d app 8000     # run locally at http://localhost:8000
node --check app/app.js                # quick syntax check
```

## Conventions

- **Record every step in git.** Make one focused commit per change with a clear message saying what changed and why, and push to `main` after each step so the history on GitHub tells the story of the build.
- After changing `build_data.py`, rerun it and commit the regenerated `app/data/*.json` with it.
- Keep the app dependency-free unless there is a strong reason; it must keep working as plain static files.
- Player name differences between Hockey Reference and PuckPedia go in `NAME_ALIASES` in `build_data.py`. Check `app/data/meta.json` → `unmatchedContracts` after each data refresh.
- Percentiles are computed per position group (F, D, G) with a minimum games-played cut (`MIN_GP_PERCENTILE`).

## Design system

The design is taken from a hockey rink. Keep new UI consistent with it:

- Colours (CSS variables in `styles.css`): `--ice` #EEF3F6 background, `--boards` #FFFFFF surfaces, `--puck` #1A1F24 text, `--blue` #1F4FA8 (above average / primary), `--red` #C8202F (below average / alerts), `--kick` #8A97A3 muted.
- Blue = good, red = bad, everywhere. Percentile colours come from `pctColor()` in `app.js`.
- Player identity colours (compare radar, name swatches): `PLAYER_COLORS` teal #00A091, amber #CC6E00, purple #8E5BC9, always in that order. They're validated for colour-blind separation; never use blue/red for player identity.
- Type: Barlow Condensed for headings, names and figures; Barlow for body text. Sentence case, no all-caps labels.
- Check new views at mobile width (~390px) as well as desktop.

## Ideas not built yet

- More NHL EDGE data per player (currently only top-10 leaderboards + McDavid's full profile)
- Previous seasons / career trends
- Shareable scouting report per player (print or PDF view)
- Custom weighting for the similar-player finder
- Goalie-specific EDGE and shot-location data
