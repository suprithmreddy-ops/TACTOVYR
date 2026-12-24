-- Where a team plants the spike, per map, in 10 m squares, with how many of those rounds they won.
SET VARIABLE team = 'Cloud9';

SELECT g.map,
       CAST(floor(p.x / 1000) AS INTEGER)                 AS cell_x,
       CAST(floor(p.y / 1000) AS INTEGER)                 AS cell_y,
       COUNT(*)                                           AS plants,
       COUNT(*) FILTER (WHERE tr.won)                     AS rounds_won,
       round(100.0 * avg(tr.won::INTEGER), 1)             AS win_pct,
       round(median(p.t_ms) / 1000.0, 1)                  AS median_plant_second
FROM plants p
JOIN games g ON g.game_id = p.game_id
JOIN team_rounds tr ON tr.game_id = p.game_id AND tr.round_no = p.round_no AND tr.team_id = p.team_id
JOIN teams t ON t.team_id = p.team_id
WHERE t.name = getvariable('team') AND p.x IS NOT NULL
GROUP BY ALL
HAVING COUNT(*) >= 3
ORDER BY g.map, plants DESC;
