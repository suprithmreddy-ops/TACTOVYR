# How TACTOVYR uses JetBrains tools

## PyCharm
- Shared run configurations in [`.run/`](.run/) start the servers, load the match data, and run the tests, coverage and builds.
- The JetBrains HTTP Client file [`http/api.http`](http/api.http) checks the API, and CI runs the same requests.
- [`qodana.yaml`](qodana.yaml) configures Qodana, which runs PyCharm's inspections on the Python code in CI.
- [`docs/jetbrains.md`](docs/jetbrains.md) explains how to debug a finding from raw events to its verdict.

## DataGrip
- The repository includes scouting queries for the DuckDB database in [`queries/`](queries/). Tests run them and compare results with the app's figures.

## AI assistance
Claude (Anthropic), used outside the JetBrains tools, helped draft this write-up and the hackathon submission, and helped restore the local setup.
