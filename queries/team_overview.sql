-- Rounds and win rates of one team on each map and side.
-- Change the team name below, then run the whole file.
SET VARIABLE team = 'Cloud9';

SELECT tr.map,
       tr.side,
       COUNT(*)                                          AS rounds,
       COUNT(DISTINCT tr.series_id)                      AS series,
       round(100.0 * avg(tr.won::INTEGER), 1)            AS win_pct,
       round(100.0 * avg(tr.first_kill::INTEGER), 1)     AS opening_won_pct,
       round(100.0 * avg(tr.planted::INTEGER), 1)        AS spike_planted_pct
FROM team_rounds tr
JOIN teams t ON t.team_id = tr.team_id
WHERE t.name = getvariable('team')
GROUP BY tr.map, tr.side
ORDER BY rounds DESC, tr.map, tr.side;
