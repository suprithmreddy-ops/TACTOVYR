-- Who starts rounds with an Operator, by map and side.
SET VARIABLE team = 'Cloud9';

SELECT rp.player_name                                     AS player,
       tr.map,
       tr.side,
       COUNT(*)                                           AS rounds,
       COUNT(*) FILTER (WHERE rp.has_operator)            AS with_operator,
       round(100.0 * avg(rp.has_operator::INTEGER), 1)    AS operator_pct
FROM round_players rp
JOIN team_rounds tr ON tr.game_id = rp.game_id AND tr.round_no = rp.round_no AND tr.team_id = rp.team_id
JOIN teams t ON t.team_id = tr.team_id
WHERE t.name = getvariable('team') AND rp.agent IS NOT NULL
GROUP BY ALL
HAVING COUNT(*) FILTER (WHERE rp.has_operator) > 0
ORDER BY with_operator DESC
LIMIT 25;
