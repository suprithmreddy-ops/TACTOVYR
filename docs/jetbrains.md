# Working on TACTOVYR in PyCharm

The project ships with shared PyCharm configuration, so a fresh clone opens ready to
run, test, inspect and debug. Running the application needs the licensed GRID data
ingested once (`scripts\ingest.ps1`, or the **Ingest licensed data** configuration);
the tests run on generated test data and need nothing else.

## Open the project

1. Run `scripts\setup.ps1` once. It creates the `.venv` virtual environment.
2. In PyCharm choose **File > Open** and select the `TACTOVYR` folder.
3. When PyCharm offers the `.venv` interpreter, accept it. Otherwise open
   **Settings > Project > Python Interpreter**, choose **Add Interpreter >
   Add Local Interpreter > Existing**, and select `.venv\Scripts\python.exe`.
4. Right-click the `backend` folder and choose **Mark Directory as > Sources Root**,
   so imports of `tactovyr` resolve in the editor.

## Run configurations

The `.run` folder holds shared run configurations. They appear in the run
widget at the top of the window, grouped into folders:

| Folder | Configuration | What it does |
|---|---|---|
| Run | App server (licensed data) | Serves the app at http://127.0.0.1:8765 on the database built from your GRID data |
| Frontend | Frontend dev server | Vite with hot reload at http://127.0.0.1:5173, forwarding API calls to port 8765 |
| (top level) | App with live frontend | Starts the app server and the frontend dev server together |
| Run | Server on test data | Builds the generated test dataset and serves it on port 8765, so you can debug and run the HTTP Client file without the licensed data |
| Data | Ingest licensed data | Reads the GRID files and rebuilds the database |
| Checks | Backend tests | The pytest suite, shown in the test runner tree |
| Checks | Backend tests with coverage | The same suite with a coverage report; fails under 90%, and writes an HTML report to `htmlcov/` |
| Checks | Query pack check | Runs every file in `queries/` against the test database and checks one against the app |
| Frontend | Frontend tests / Frontend typecheck | Vitest and the TypeScript compiler |
| Frontend | Frontend build | The production frontend the server serves |
| Frontend | Browser tests | Every page in Chrome at laptop and phone size, with accessibility checks; start **Server on test data** first, and the first time run `npx playwright install chromium` in `frontend` |

Choose a configuration and press **Shift+F10** to run it, or **Shift+F9** to debug it.

## API contract tests with the HTTP Client

`http/api.http` describes every endpoint with response checks, including the
security headers and the requests the server must refuse: malformed input, unknown
teams, writes, foreign host names and reversed date ranges.

1. Start **App server (licensed data)**.
2. Open `http/api.http`, pick the **local** environment in the editor toolbar, and click
   **Run All Requests in File**.
3. The Services tool window lists each request with its passed and failed checks.

The requests find a team and a habit from the first response, so the same file works
on any dataset. CI runs it with the JetBrains HTTP Client CLI against the API serving
generated test data (`tests/contract_server.py`), so a change that breaks the API
contract fails the build.

## Code inspection with Qodana

`qodana.yaml` configures Qodana Community for Python, the PyCharm inspection engine
run outside the IDE. CI fails if it reports any problem, so the backend stays free
of unresolved references, shadowed names and unused code. To see the same report in
the IDE, open **Tools > Qodana > Try Code Analysis with Qodana** and run it locally.
The local run needs Docker or the Qodana CLI; without either, use **Code > Inspect
Code** for the built-in inspections.

## Debug a finding

To follow one habit from raw events to the verdict on the Strategy Validation page:

1. Set breakpoints in `backend/tactovyr/analysis/validation.py`: in `_evaluate`, where
   a pattern gets its frequency, interval and status, and in `tendency_validation`,
   where discovery results are checked against the later period.
2. Start **App server (licensed data)** with **Debug** (Shift+F9).
3. Open http://127.0.0.1:8765, go to **Strategy Validation**, and step through the
   calculation in the Debugger tool window. The Variables pane shows the round
   counts and Wilson intervals behind each status.

`backend/tactovyr/replay.py` is the place to break when you want to see how a single
event is replayed, including reverted events and restarted rounds.

## Debug an opening duel or a buy

The opening-duel and buy analyses are short, which makes them good places to watch the numbers form:

1. Set a breakpoint in `backend/tactovyr/analysis/openings.py`, on the loop that credits each
   opening duel to a player, or in `backend/tactovyr/analysis/economy.py`, in
   `situation_rows`, where each round gets the situation it started in.
2. Start **Server on test data** with **Debug** (Shift+F9). No licensed data is needed.
3. Open http://127.0.0.1:8765/api/openings?team_id=9001 or
   http://127.0.0.1:8765/api/economy?team_id=9001 in the browser, and step through.

## Test coverage

Run **Backend tests with coverage**. The test runner shows the results, the console prints
the files that are not fully covered, and `htmlcov/index.html` opens the line-by-line report
in the browser. CI runs the same command and fails if coverage drops under 90%.

## Explore the database in DataGrip

The analysis tables are a DuckDB file, `var/tactovyr.duckdb`. DataGrip, JetBrains' database
IDE, is free for non-commercial use and opens it directly. `queries/` holds ready scouting
queries; `queries/README.md` lists them.

1. Install DataGrip and choose **Non-commercial use** when it starts.
2. Choose **File > New > Data Source > DuckDB**.
3. Set **File** to the full path of `var\tactovyr.duckdb` in your project folder.
4. On the **Advanced** tab, add the property `duckdb.read_only` with the value `true`.
   The app server keeps the database open; read-only connections can share it.
5. The database is written by DuckDB 2.0. If the connection test reports a storage or
   version error, open the **Drivers** tab, select **DuckDB**, and choose driver version
   2.0.1 or a later 2.0 release. If it is not offered, download `duckdb_jdbc-2.0.1.0.jar`
   from Maven Central and add it under **Driver Files**.
6. Click **Test Connection**, then **OK**.
7. Open a file from `queries/` (**File > Open**), choose the data source in the editor
   toolbar, change the team name on the `SET VARIABLE` line, and run the whole file
   (**Ctrl+Enter**, then **Execute All**).

Close the data source before running an ingestion, which rewrites the database.

## Before committing

Run **Backend tests with coverage**, **Frontend tests** and **Frontend typecheck**, or
`scripts\check.ps1` in the terminal, which also runs the security checks. Commit from
**Git > Commit** (Ctrl+K). The commit dialog shows the changed files and can run code
analysis on them first.
