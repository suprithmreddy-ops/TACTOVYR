-- The spots a team casts the same ability from most often in the buy phase and the first 25 seconds.
-- Spots are 8 m squares (800 cm), the same size the habit analysis uses.
SET VARIABLE team = 'Cloud9';

WITH team_rounds_in AS (
    SELECT tr.* FROM team_rounds tr JOIN teams t ON t.team_id = tr.team_id
    WHERE t.name = getvariable('team')
),
totals AS (SELECT map, side, COUNT(*) AS rounds FROM team_rounds_in GROUP BY ALL)
SELECT s.map,
       s.side,
       c.ability,
       CAST(floor(c.x / 800) AS INTEGER)                              AS cell_x,
       CAST(floor(c.y / 800) AS INTEGER)                              AS cell_y,
       COUNT(DISTINCT s.game_id || ':' || s.round_no)                 AS rounds_with,
       any_value(t.rounds)                                            AS rounds_total,
       round(100.0 * COUNT(DISTINCT s.game_id || ':' || s.round_no) / any_value(t.rounds), 1) AS pct_of_rounds
FROM team_rounds_in s
JOIN casts c ON c.game_id = s.game_id AND c.round_no = s.round_no AND c.team_id = s.team_id
JOIN totals t ON t.map = s.map AND t.side = s.side
WHERE c.x IS NOT NULL AND c.t_ms >= -60000 AND c.t_ms < 25000
GROUP BY s.map, s.side, c.ability, cell_x, cell_y
HAVING COUNT(DISTINCT s.game_id || ':' || s.round_no) >= 4
ORDER BY pct_of_rounds DESC
LIMIT 25;
