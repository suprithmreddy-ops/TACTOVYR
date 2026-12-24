-- What a team buys in the round after a pistol round, next to every team.
-- Buys come from the team's total loadout value at the end of the buy phase (eco, half, full).
SET VARIABLE team = 'Cloud9';

WITH after_pistol AS (
    SELECT nxt.team_id, nxt.buy, pistol.won AS won_pistol
    FROM team_rounds pistol
    JOIN team_rounds nxt ON nxt.game_id = pistol.game_id AND nxt.team_id = pistol.team_id
                        AND nxt.round_no = pistol.round_no + 1
    WHERE pistol.round_no IN (1, 13)
)
SELECT CASE WHEN a.won_pistol THEN 'won the pistol' ELSE 'lost the pistol' END AS situation,
       CASE WHEN t.name = getvariable('team') THEN getvariable('team') ELSE 'every team' END AS who,
       COUNT(*)                                                    AS rounds,
       round(100.0 * avg((a.buy = 'eco')::INTEGER), 1)             AS eco_pct,
       round(100.0 * avg((a.buy = 'half')::INTEGER), 1)            AS half_pct,
       round(100.0 * avg((a.buy = 'full')::INTEGER), 1)            AS full_pct
FROM after_pistol a
JOIN teams t ON t.team_id = a.team_id
GROUP BY ALL
ORDER BY situation, who DESC;
