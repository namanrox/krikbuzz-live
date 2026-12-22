// The ONLY data the LLM is allowed to see for Q&A and summaries. Every number here
// is computed by code from stored balls; the model just phrases it.
import { fullScorecard, snapshot } from './scorecard.js';

export function buildFacts(match, state) {
  const card = fullScorecard(state);
  const live = snapshot(state);
  return {
    match: match.title,
    teams: [match.teamA, match.teamB],
    status: state.status,
    result: state.result,
    oversPerInnings: state.oversPerInnings,
    ballsBowled: card.innings.reduce((s, i) => s + i.legalBalls, 0),
    innings: card.innings.map((i) => ({
      number: i.number,
      battingTeam: i.battingTeam,
      bowlingTeam: i.bowlingTeam,
      score: `${i.runs}/${i.wickets}`,
      runs: i.runs,
      wickets: i.wickets,
      overs: i.overs,
      runRate: i.runRate,
      target: i.target,
      complete: i.complete,
      extras: i.extras,
      batters: i.batters.map(({ atCrease, ...b }) => ({ ...b, status: b.dismissal === 'not out' ? 'not out' : 'out' })),
      bowlers: i.bowlers,
      fallOfWickets: i.fallOfWickets,
      runsPerOver: i.runsPerOver,
    })),
    current: live && !live.inningsComplete
      ? {
          battingTeam: live.battingTeam,
          striker: live.striker,
          nonStriker: live.nonStriker,
          bowler: live.bowler,
          runsNeeded: live.runsNeeded,
          ballsLeft: live.ballsLeft,
          requiredRunRate: live.requiredRunRate,
        }
      : null,
  };
}

export function knownPlayers(match) {
  return Object.values(match.squads).flat();
}
