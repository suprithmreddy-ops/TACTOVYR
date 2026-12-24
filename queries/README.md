# Scouting queries

Plain SQL over the database the app builds (`var/tactovyr.duckdb`). Open them in
DataGrip with a read-only DuckDB data source; `docs/jetbrains.md` has the steps.
Each file sets the team on its first statement:

```sql
SET VARIABLE team = 'Cloud9';
```

Change the name, then run the whole file. Team names are as they appear in the app's
team list.

| File | Answers |
|---|---|
| `team_overview.sql` | Rounds, win rate, opening duels and plants on each map and side |
| `opening_duels.sql` | Who takes the opening duel and how often they win it |
| `buys_after_pistol.sql` | What the team buys after winning or losing a pistol round, next to every team |
| `weapon_choices.sql` | Each player's main weapon on full buys |
| `operator_players.sql` | Who starts rounds with an Operator, by map and side |
| `utility_spots.sql` | The spots they cast the same ability from most, in 8 m squares |
| `spike_plants.sql` | Where they plant the spike and how those rounds ended |
| `data_coverage.sql` | Series, games and rounds per event and analysis period |

The queries only read. The tests run every file against the test database, and check
that `opening_duels.sql` gives the same numbers as the Opening Duels page.
