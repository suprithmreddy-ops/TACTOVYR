# Analytical methodology

This document defines every number TACTOVYR shows. The thresholds referred to here are constants in `backend/tactovyr/criteria.py`; their hash (the analysis plan version) is attached to every validation result and printed on every brief.

## Data handling

**Series selection.** Series are chosen from `val/series.csv` by event name. Directories are never listed. Each selected feed and its ability supplement are streamed through a zstd decoder with a capped window size, a 4 GB cap on decompressed bytes and a 32 MB cap per line.

**Replay.** Envelopes are processed in order. An event is rejected if its type is not `{actor.type}-{action}-{target.type}`, if it lacks an ID, or if its ID was already seen. The facts TACTOVYR keeps (game starts, round starts, end of buy phase, ability casts, kills, plants, round wins, round ends) are stored under their event ID:

- an event with `revertedEventId` deletes exactly the fact it reverts;
- a second start of the same round number discards everything recorded for the earlier attempt;
- a reverted game start removes the game;
- a game is kept only if it appears in the last full state of its feed session, and is analysed only if GRID marks the session valid and the game finished;
- each feed session is replayed separately.

Partial states are never treated as deletions. Identifiers stay strings throughout.

**Check against the source.** For the 130 ingested series, every one of the 324 maps in `meta/games.csv` is present, its score matches, and the number of rebuilt rounds equals the sum of the two scores for every valid, finished map. 445 reverted events were matched; no revert of a tracked event type went unmatched.

## Shared round context

`team_rounds` has one row per team per round, with map, side, period, win, win type, both teams' total loadout value at the end of the buy phase, Operator count, whether the spike was planted, and whether the team got the first kill.

Economy buckets by total team loadout value at the end of the buy phase:

| Bucket | Rule |
|---|---|
| Pistol | Rounds 1 and 13 |
| Full | 18,000 or more |
| Half | 9,000 to 17,999 |
| Eco | Below 9,000 |

## Positions

Cast position: the supplement's interpolated position when its quality is `ok`, `missing_after` or `missing_before`; for `gap_exceeded`, the sample frame nearest in time; otherwise GRID's 2D position. Casts from VCT Americas 2025 (once-per-second tracking) are flagged as low rate. No landing point, trajectory or coverage area is estimated.

Kill positions are the killer's and victim's positions on the kill event.

Movement comes from the series state that GRID events carry: every player's position and health. Ingestion keeps at most one such snapshot every 0.5 seconds per round, and stores each round's snapshots with its hits, deaths, revives and spike events as a compressed track. Each hit keeps the amount, the victim's health after it, where it landed (head, body or leg), the weapon or ability, and where both players stood; hits from opponents, teammates and a player's own utility are all kept. In the 2025 data a round has about 40 snapshots; the gap between snapshots has a median of about 1.5 seconds and is longer in quiet moments. Movement is used for replays and the map schematic only, not in any analysis.

Round Replay draws each player between known positions: the snapshots plus the exact positions of their own casts, hits and kills. Where a straight line between two of them would cross a wall, the player is moved along the shortest route over open floor instead, at a steady speed; the floor is the same set of 2 m cells the map is drawn from, and diagonal steps never cut a wall corner. Positioning samples each player every two seconds the same way, and joins the samples the same way. Only the two ends of such a route are recorded, so the route is an estimate of where the player went. Health is the latest of the snapshot health and the health left after each hit, so it drops at the moment a hit lands. Reported health can reach 0 or below during a burst the player survives, so a living player is shown with at least 1.

Deaths come only from death events: kills by an opponent, team kills and self-kills (deaths to a player's own damage, such as a fall). The series state's alive flag is usually missing and a dead player's health there keeps its last value, so neither decides a death. A dead player is back in the round at their revive event (Sage's resurrection or Clove's self-revive); if that event were missing, the first sign of life would be used instead: taking damage at least a second after dying, or being seen more than 1.5 m from where they fell. Checked against the raw event files for all 6,792 rounds, every kill, team kill and self-kill appears at its recorded time, every revive event is matched to the millisecond, and the health shown at the moment of each of the 128,656 hits that report health equals the health the hit left.

Positioning samples every player of the team every two seconds, from ten seconds before the barriers drop to ninety seconds after, using the same straight-line joins between snapshots. A player has no position after they die or outside the span of their snapshots. Single snapshots that jump far away and straight back, or fall outside the map, are treated as tracking errors and skipped. The most used spots are 6 m squares ranked by the number of rounds with at least one player in them, each at least two squares from a better one.

Won vs lost splits the same rounds by result. For each 6 m square it compares the share of won rounds with a player in it against the share of lost rounds. A square is listed when the gap is at least 15 points, at least three rounds on the favoured side are in it, and a two-proportion z-test (pooled standard error) gives |z| ≥ 1.96. Comparing needs at least five won and five lost rounds. Many squares and moments are checked at once and nothing is held out, so these differences are leads for review in Round Replay, not findings of the validation plan.

The map schematic is the set of 2 m cells where living players stood, or where casts and kills happened, at least three times across all teams. It is oriented by game coordinates and is not an official map image.

The 3D views stand the same schematic up as a model: a floor tile for every cell in it and a wall on every empty cell next to one, so walls follow the edges of the played space rather than the real level geometry. In Round Replay, player paths, casts and kills use the same positions as the 2D view; a cast is marked where the player stood when using it, because where the utility landed is not in the data. Kill tracers run between the killer's and the victim's recorded positions at the moment of the kill. Hits come from the damage events, with the amount shown above the victim (yellow for a headshot); the health ring follows the health described above. The space tint colours each floor cell by the side of the nearest living player within 30 m: it shows who is closer to each part of the map, not who controls it in the game's sense. In the time tower, height is round time from when the barriers drop, scaled so a 100-second round stands 55% of the map's width tall on every map. In Positioning, a column's height is the share of rounds with a player in its 4 m square at that moment, on a square-root scale where full height means every round; squares reached in only one round are left out. On the Overview, column height is the number of rounds with a cast of the featured ability in each 4 m square.

## Ability categories

GRID does not classify abilities. TACTOVYR groups them by tactical role (smoke, flash, recon, trap, wall, damage, crowd control, movement, support, ultimate) in `backend/tactovyr/catalog.py`. Unlisted abilities are `other` and are excluded from pattern discovery.

## Recurring cast locations (tendencies)

For a team, map and side in a period:

- **window:** from 60 seconds before the buy phase ends to 25 seconds after it (buy-phase setup and opening);
- **pattern:** the same ability cast from the same 8 m grid cell in that window;
- **frequency:** rounds with the pattern divided by the team's rounds on that map and side;
- **league rate:** the same share over every other team's rounds on that map and side;
- **found** when the team has at least 10 rounds, the pattern occurred in at least 4 of them, the frequency reaches the minimum frequency, and the lower bound of the 95% Wilson interval is above the league rate.

The Tactical Map also reports the round win rate with and without the pattern. This is descriptive and is not used in any decision.

## Validation of tendencies

| Period | Series | Use |
|---|---|---|
| Discovery: VCT Americas Kickoff and Stage 1 2025 (16 Jan to 4 May) | 64 | Discover |
| Tuning: Masters Toronto (7 to 22 June) | 24 | Choose the minimum frequency |
| Held-out: VCT Americas Stage 2 2025 (18 Jul to 31 Aug) | 42 | Evaluate once |

Series are assigned whole, so rounds from one match never cross a boundary, and the periods do not overlap in time.

1. Candidate patterns are counted on discovery data only.
2. For each candidate minimum frequency (25%, 35%, 45%), the patterns found are checked on the tuning period. The candidate with the highest share of checkable patterns that held is kept, provided at least five could be checked; otherwise 35% is used.
3. The patterns found with that threshold are checked once on the held-out period.

In the evaluation period a pattern is:

- **held** if the team has at least 8 rounds on that map and side, the lower 95% Wilson bound of its frequency is above the other teams' rate, and the upper bound is at least the discovery threshold;
- **did not hold** if it has enough rounds but fails either test;
- **not enough evidence** with fewer than 8 rounds or no league comparison.

As a baseline, the same test is applied to every candidate that did not pass discovery.

When a pattern did not hold and the agent that owns the ability was not played on that map and side in the held-out period, the interface says so; this usually means a composition change rather than a changed habit.

**Change to the rule.** The first version required only that the held-out lower bound exceed the league rate. A test on generated data and the first held-out run showed that this counted a pattern as held after it had dropped from 74% to 11% of rounds. The upper-bound condition was added so a pattern must remain plausibly as frequent as when it was found. The change made the held-out result stricter (support fell from 41% to 38%); thresholds were not otherwise changed after held-out results were seen.

**Result on licensed data (plan 2366c949b8bd).** The tuning period chose 45%. Of 172 tendencies found in discovery, 92 could be checked: 35 held, 57 did not, and 80 had too few held-out rounds. The baseline held 8% of the time (111 of 1,469 checkable).

## Counter-Strategy Lab

**Situation.** An opponent behaviour visible in a round, on a map (or pooled over all maps) with the opponent on a given side: either holding at least one Operator at the end of the buy phase, or a recurring cast location as defined above.

**Pool.** Every round from any team in which both teams made a full buy and the round lasted at least 25 seconds after the buy phase, so an opening-window response was possible. Pooling across teams gives sample size; it also means the comparison mixes teams of different strength, which is stated in the interface.

**Responses** by the other team: holding an Operator at the end of the buy phase, or casting at least one recon, flash, smoke, damage or crowd-control ability in the first 25 seconds.

**Comparison.** Within the situation rounds, responder win rate with the response minus without it. A 90% interval comes from 2,000 bootstrap resamples of whole series (seeded), because rounds within a series are correlated. Each arm needs at least 30 rounds and 5 series; otherwise no difference is computed.

**Status.**

| Status | Meaning |
|---|---|
| Not enough evidence | Either period lacks the minimum rounds or series. |
| No clear difference | The discovery interval includes zero; nothing is claimed. |
| Held in later matches | Discovery interval excludes zero, and the held-out difference has the same sign with an interval that also excludes zero. |
| Did not hold | Enough held-out data, but the held-out result is not the same clear difference. |

Only responses that held with a positive difference are shown as worth preparing. A response that held with a negative difference is shown as a caution.

**Result on licensed data.** Across 24 Operator situations and 114 recurring-location situations, no response met the held-out test. The closest was pooled across maps: against a defending Operator, attackers who flashed early won 8.5 points more often in discovery (90% interval 2.4 to 14.4), but only 3.8 points more in held-out matches (−5.8 to 12.8).

No machine-learning model is used. The transparent comparisons above have not been shown to be outperformed on this data, and the held-out results give no reason to add one.

## Operator Profiler

Per player: rounds, rounds starting with an Operator (with a 95% Wilson interval), the same share by side, in full buys, and in the discovery versus held-out periods; kills credited to the Operator; opening kills with it; and the team's round win rate in rounds the player started with it. Per map and side: share of rounds and of full buys with at least one Operator, and full-buy win rates with and without one. A recurring Operator spot is a 6 m cell with at least three Operator kills across at least two series.

## Opening Duels

The opening duel is the first kill of a round, as marked in the data. It is credited to the
team's player who was in it: the killer if the team won it, the victim if it lost. A team's
opening rate is the share of its rounds in which it got the first kill; every team's rate over
the same maps, sides and periods is shown next to it, and across every team it is 50% by
construction when no side is chosen. Round win rates after winning and after losing the duel
use the same rounds.

A player is compared with the rate every team's players win opening duels on attack and on
defence, weighted by how many of the player's duels were on each side. The player's rate is
marked as different only when its 95% Wilson interval leaves that expected rate out and the
player has at least 10 duels. The earlier and later rates use the discovery and held-out
periods. Timing is the round clock of the first kill, from the end of the buy phase. Duel
locations use the point halfway between the two players, in 6 m squares, per map and side.

## Economy & Buys

A team's buy is eco, half or full from its total loadout value at the end of the buy phase
(thresholds in `criteria.py`). Pistol rounds and overtime rounds are not classified. Each
other round gets the situation it started in, from the previous round of the same game and
half: after winning or losing a pistol round, after a win, after one loss, or after two or more
losses in a row. Every team's buys in the same situation, over the same maps, sides and periods,
are shown for comparison. A sentence calls a difference clear only when the 95% Wilson interval
of the team's share leaves every team's share out.

The next-buy prediction gives each buy a chance in each situation and side: the team's own
count, plus every team's habit weighted as five rounds, so a situation the team has rarely been
in leans on every team. It is fitted on the discovery and tuning periods and scored once on the
held-out period, against a prediction from every team's habits alone and against the team's
usual buy whatever the situation. The score is the share of rounds where the most likely buy was
the one made, and the log loss. The team's own prediction is called better or worse only with
at least 40 held-out rounds, a log loss at least 0.02 lower or higher, and no worse or better
accuracy; otherwise the two are reported as about equal. The expectation table shown on the page
is then fitted on all periods.

## Takeaways

Each page opens with a few sentences written from the figures on that page and nothing else,
so a sentence and the table under it cannot disagree. Sentences about differences use the
same interval rules as the tables.

## Weak spots

A situation (full buys on both sides, pistol rounds, retakes after a plant, holding a plant, rounds after losing the opening duel) is flagged for a map and side when the team has at least 15 rounds in it and the upper bound of its 95% Wilson interval is below the win rate of every other team in the same situation.

## Coach Brief

The brief is filled from templates with numbers taken from the modules above. Priorities are, in order: tendencies that held, the three largest weak spots, up to two Operator players (at least 15% of 30 or more rounds), and responses that held. If a section has no qualifying evidence, it says so.
