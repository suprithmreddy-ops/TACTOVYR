# TACTOVYR

Tactical intelligence and strategy validation for VALORANT coaches. Discover. Counter. Validate.

TACTOVYR reads professional match data event by event and helps a coach prepare for an opponent: what they repeat, how other teams fared when they answered it, and whether each finding still held in matches played after it was found. A finding that fades is reported as such.

TACTOVYR runs on your own machine against the licensed GRID match data. Nothing is uploaded, and the data never leaves your computer.

## What it does

| Module | Question it answers |
|---|---|
| Tactical Map | Where does this team cast each ability, where do its duels happen, and which cast locations recur? Filters by side, round type (pistol, eco, half buy, full buy), round phase, player, agent, utility type, ability, match and date. Click any cast or duel to watch that round. |
| Round Replay | Watch any round play out on the map: every player's movement, health after every hit, utility, damage and deaths, with a kill feed that also shows team kills, deaths to a player's own damage and revives. From a habit, step through exactly the rounds where it happened. Switch to 3D to turn and zoom around the round on a model of the map: kill tracers from killer to victim, health rings, the damage of each hit (headshots marked), and the floor tinted by which side's players are nearest. Pick a player to highlight or follow, view from either side's start, or show the replay full screen. The time tower shows the whole round at once, with height as the round clock and each kill as a rung between killer and victim. |
| Positioning | See where the team's players stand at any second of the round, across every round on the map: their usual setup, the most used spots and how they take space as the clock runs. Filter by side, buy and result, follow one player, and open any round from its dot. Won vs lost puts the two side by side and marks the spots used clearly more in one than the other. In 3D, columns rise from each square by the share of rounds with a player there, green and brown side by side when comparing. |
| Opening Duels | Who takes the first fight of the round, how often they win it, where and when it happens, and how much the round depends on it, each against every team. Players whose record differs beyond chance are marked. |
| Economy & Buys | What the team buys after a pistol round, after a win and after a run of losses, which weapons they pick on each buy, and how well their next buy can be called, with the prediction scored on later matches. |
| Operator Profiler | Who starts rounds with an Operator, on which maps, sides and buys, how that changed over time, and where Operator kills happen. |
| Counter-Strategy Lab | For an opponent tendency, how did teams that visibly responded in a given way do compared with teams that did not, first in earlier matches and then in later ones? |
| Strategy Validation | Of the tendencies found in early matches, which still held in later matches that played no part in finding them? |
| Match Prep | One screen before a match: what to prepare for first, the habits that held, what has worked against them, how they open rounds and how they buy. |
| Coach Brief | A printable preparation or self-scouting report assembled only from the results above, with evidence references, and a one-click summary sized for a team chat message. |

![Overview with the strongest habit that held in later matches](docs/images/overview.png)

![Tactical Map with a recurring cast location selected](docs/images/tactical-map.png)

![Round Replay stepping through the rounds where a habit happened](docs/images/round-replay.png)

![Positioning: where the team stands 20 seconds into its attack rounds, with the most used spots ranked](docs/images/positioning.png)

| Round Replay in 3D | Time tower | Positioning in 3D |
|---|---|---|
| ![A fight on a 3D model of Lotus: kill tracers, health rings and the floor tinted by the nearer side](docs/images/round-replay-3d.png) | ![The same round as a time tower: height is the round clock, kills are rungs](docs/images/time-tower.png) | ![Where the team stands 20 seconds into its attack rounds, as columns](docs/images/positioning-3d.png) |

| Opening Duels | Economy & Buys | Match Prep |
|---|---|---|
| ![Opening Duels](docs/images/opening-duels.png) | ![Economy & Buys](docs/images/economy-and-buys.png) | ![Match Prep](docs/images/match-prep.png) |

| Strategy Validation | Counter-Strategy Lab | Coach Brief |
|---|---|---|
| ![Strategy Validation](docs/images/strategy-validation.png) | ![Counter-Strategy Lab](docs/images/counter-strategy-lab.png) | ![Coach Brief](docs/images/coach-brief.png) |

Screenshots show the application running on the licensed GRID data.

All modules share one ingestion pipeline, one DuckDB database and one set of analytical definitions. Self-scouting uses the same analysis with the team set to your own.

## Requirements

- Windows 10 or 11, macOS or Linux
- Python 3.11 or newer
- Node.js 22.12 or newer
- About 1 GB of free disk space for the analytical database, plus the data repository

Everything runs locally; no cloud service or paid API is used.

## Install

Clone this repository, then from its folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
```

`setup.ps1` creates `.venv`, installs the pinned Python packages, installs and builds the frontend with `npm ci`, and copies `.env.example` to `.env`.

## Configure the match data

The match data is licensed separately and is never stored in this repository. Keep your local copy of the GRID VALORANT data repository outside the project folder and set `STL_DATA_DIR` in `.env` to its path, either relative to the project or absolute:

```
STL_DATA_DIR=../grid-data
```

The folder must contain `val/series.csv`, `val/`, `val-ability-supplements/` and `meta/teams.csv`.

Ingestion reads only the VALORANT series listed for the configured events (VCT Americas Kickoff, Stage 1 and Stage 2 2025, and Masters Toronto), streams each compressed file without unpacking it to disk, and writes `var/tactovyr.duckdb`, which git ignores.

```powershell
powershell -File scripts\ingest.ps1
```

Stop the app first, and close the database in DataGrip if it is open there: ingestion rebuilds the database file and says so if another program has it open. Ingesting the 130 configured series takes several minutes and uses under 300 MB of memory. Re-running skips series whose source file has not changed; an interrupted run keeps every completed series.

## Run

```powershell
powershell -File scripts\start.ps1
```

Open http://127.0.0.1:8765. The server listens on the local machine only and accepts only `localhost` and `127.0.0.1` as host names.

For frontend development, run the server and then `npm run dev` in `frontend`; Vite proxies `/api` to the server.

## Hosted demo

The project can also run on Vercel as a public demo. `vercel.json` points Vercel at `app.py`, and every build runs `scripts/build_demo.py`, which generates the same invented test dataset the tests use, loads it and builds the frontend. The hosted demo therefore shows made-up teams, players and matches, never the licensed data. When it runs on Vercel, the server also accepts the deployment's own host names, which Vercel sets for each deployment.

## Working in PyCharm

The repository includes shared PyCharm run configurations for the servers, ingestion, tests, coverage and builds, JetBrains HTTP Client contract tests for the API, and a Qodana configuration that CI enforces. A server on generated test data lets you debug and run the contract tests without the licensed data. `queries/` holds scouting queries for DataGrip, tested against the app's own figures. [docs/jetbrains.md](docs/jetbrains.md) covers setup, running, debugging step by step, coverage, and opening the database in DataGrip.

## How the analysis works

The full definitions are in [docs/methodology.md](docs/methodology.md). In short:

- **Events.** Each series feed is replayed in order. Rolled-back events (`revertedEventId`) are removed, restarted rounds keep only the final attempt, abandoned maps are dropped, and only valid, finished maps are analysed. Scores rebuilt from the events match the source metadata for every ingested map.
- **Movement.** Players move between their recorded positions along open floor rather than through walls; the route between two recorded positions is an estimate.
- **Positions.** Ability positions come from the ability supplement when its quality allows, otherwise from GRID's 2D position. They are cast positions; landing points are not in the data and are never drawn. The map view is a schematic made from observed positions, not an official map image.
- **Operator.** Possession is read from each player's inventory when the buy phase ends. A kill credited to the Operator proves the weapon was used then, nothing more.
- **Recurring cast location.** The same ability cast from the same 8 m cell in the buy phase or first 25 seconds, in a minimum share of a team's rounds on a map and side, with a lower 95% Wilson bound above the rate of every other team.
- **Opening duels.** The first kill of each round, credited to the team's player who was in it. Each player is compared with the rate every team's players win on the same sides; a difference is marked only when the 95% Wilson interval leaves that rate out.
- **Buys.** Eco, half or full from the team's loadout value at the end of the buy phase. Each round's situation (previous result in the same half, losses in a row, after a pistol round) is known before it starts. The next-buy prediction is fitted on discovery and tuning matches and scored once on held-out matches, against every team's habits and against the team's usual buy.
- **Counter comparisons.** Full-buy rounds on both sides that lasted at least 25 seconds. A response is something the responding team visibly did: held an Operator, or used recon, flash, smoke, damage or crowd-control utility in the first 25 seconds. Win-rate differences come with 90% intervals from a bootstrap that resamples whole series. Comparisons with fewer than 30 rounds or 5 series per arm are reported as insufficient.

### Historical validation

Every series belongs to exactly one period, assigned by event and therefore by date:

| Period | Events | Role |
|---|---|---|
| Discovery | VCT Americas Kickoff and Stage 1 2025 | Find tendencies and associations |
| Tuning | Masters Toronto 2025 | Choose the minimum frequency from 25%, 35% or 45% |
| Held-out | VCT Americas Stage 2 2025 | Check once |

A tendency holds if, in held-out matches, the team has at least 8 rounds on that map and side, its lower 95% bound is still above other teams, and its upper bound still reaches the discovery threshold. A counter association holds only if its discovery interval excludes zero and the held-out difference has the same sign with an interval that also excludes zero. The thresholds live in `backend/tactovyr/criteria.py`; their hash is shown with every validation result.

With the licensed data, 35 of the 92 discovered tendencies that could be checked held in held-out matches (38%), against 8% of the patterns that did not pass discovery. None of the counter-strategy responses met the held-out test; the lab shows the comparisons and says so.

## Tests and checks

```powershell
powershell -File scripts\check.ps1
```

This runs the backend tests with coverage (pytest, at least 90%, on generated test data in the GRID file format, because the licensed data may not be copied to test machines), Bandit, pip-audit, npm audit, TypeScript type checking, the frontend tests (Vitest) and the production build, runs every query in `queries/` against the test database, and fails if any licensed-data file type is tracked by git. The GitHub workflow runs the same checks plus Gitleaks, Qodana Community for Python, the HTTP Client contract tests in `http/api.http`, and browser tests (Playwright with the axe accessibility checks, `npm run e2e` in `frontend`) that open every page at laptop and phone size, check the 3D views and full screen, and fail on any script error, sideways scrolling or serious accessibility problem, all against the API serving that test data on every push. Dependabot reports dependency updates and security advisories. Security design and scan results are in [docs/security.md](docs/security.md).

## Limitations

- The bundled event scope is 130 series from VCT Americas and Masters Toronto 2025. Many team, map and side combinations have too few rounds for held-out checks, and counter comparisons are usually limited by sample size.
- VCT Americas 2025 movement was sampled once per second, so cast positions there can be off by several metres.
- Utility landing points, smoke coverage and trap triggers are not in the data.
- Positions are recorded about once a second, sometimes less often; movement between them is estimated along open floor.
- Map layouts are not in the data. The map outlines and the 3D models are built from every spot players were seen standing, so they follow the space that was played rather than the exact level design.
- Comparisons between teams show association, not cause. Opponents who respond differently also differ in other ways.
- The licensed data may only be used during its licence period; after that the application keeps working on other data you are allowed to use.

## Licence and attribution

TACTOVYR's source code is released under the [MIT License](LICENSE). The licence covers the code and documentation only. It does not cover the GRID match data, the ability supplements, any data derived from them, or the screenshots in `docs/images`, which show that data.

Match data is provided by [GRID](https://grid.gg). The GRID series event files are © GRID eSports GmbH and Riot Games, Inc.; the ability supplements and metadata are © Cloud9 Esports, Inc. The data is proprietary, is not included in this repository, and is used under its own licence. VALORANT is a trademark of Riot Games, Inc. TACTOVYR is not endorsed by or affiliated with Riot Games, GRID or Cloud9.

Fonts: Big Shoulders Display by Patric King and IBM Plex Sans by IBM, both under the SIL Open Font License 1.1, via Fontsource. The 3D views use [three.js](https://threejs.org) under the MIT License.
