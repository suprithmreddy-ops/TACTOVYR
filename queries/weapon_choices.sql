-- Each player's main weapon on full buys.
SET VARIABLE team = 'Cloud9';

SELECT rp.player_name                                           AS player,
       COUNT(*)                                                 AS full_buys,
       COUNT(*) FILTER (WHERE rp.main_weapon = 'vandal')        AS vandal,
       COUNT(*) FILTER (WHERE rp.main_weapon = 'phantom')       AS phantom,
       COUNT(*) FILTER (WHERE rp.main_weapon = 'operator')      AS operator,
       COUNT(*) FILTER (WHERE rp.main_weapon NOT IN ('vandal', 'phantom', 'operator')) AS other
FROM round_players rp
JOIN team_rounds tr ON tr.game_id = rp.game_id AND tr.round_no = rp.round_no AND tr.team_id = rp.team_id
JOIN teams t ON t.team_id = tr.team_id
WHERE t.name = getvariable('team') AND tr.buy = 'full' AND rp.agent IS NOT NULL
GROUP BY rp.player_name
ORDER BY full_buys DESC;
