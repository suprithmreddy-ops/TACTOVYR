-- What the database holds: series, games and rounds per event and analysis period.
SELECT s.event,
       s.split                                            AS period,
       COUNT(DISTINCT s.series_id)                        AS series,
       COUNT(DISTINCT r.game_id)                          AS games,
       COUNT(*)                                           AS rounds,
       min(CAST(s.scheduled_start AS DATE))               AS first_match,
       max(CAST(s.scheduled_start AS DATE))               AS last_match
FROM series s
JOIN rounds r ON r.series_id = s.series_id
GROUP BY ALL
ORDER BY first_match;
