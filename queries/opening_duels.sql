-- Who takes the opening duel for a team, and how often they win it.
-- A duel counts for the player of the team who was in it: the killer if the team won it, the victim if it lost.
SET VARIABLE team = 'Cloud9';

WITH team AS (SELECT team_id FROM teams WHERE name = getvariable('team')),
duels AS (
    SELECT CASE WHEN k.killer_team = (SELECT team_id FROM team) THEN k.killer_id ELSE k.victim_id END AS player_id,
           k.killer_team = (SELECT team_id FROM team)                                             AS won,
           tr.side
    FROM kills k
    JOIN team_rounds tr ON tr.game_id = k.game_id AND tr.round_no = k.round_no
                       AND tr.team_id = (SELECT team_id FROM team)
    WHERE k.first_kill
)
SELECT any_value(n.player_name)                          AS player,
       COUNT(*)                                          AS duels,
       COUNT(*) FILTER (WHERE d.won)                     AS won,
       round(100.0 * avg(d.won::INTEGER), 1)             AS won_pct,
       COUNT(*) FILTER (WHERE d.side = 'attacker')       AS on_attack,
       COUNT(*) FILTER (WHERE d.side = 'defender')       AS on_defence
FROM duels d
JOIN (SELECT player_id, any_value(player_name) AS player_name FROM round_players GROUP BY player_id) n
  ON n.player_id = d.player_id
GROUP BY d.player_id
HAVING COUNT(*) >= 10
ORDER BY duels DESC;
