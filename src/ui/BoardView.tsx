import { useEffect, useState } from 'react';
import {
  subscribeBoothSync,
  type BoothSyncMessage,
} from '../booth/broadcastSync';
import { loadBoothStats, type BoothStats } from '../engine/storage';

interface LastMatchFlash {
  winner: string;
  reactionMs: number | null;
  baitStreak: number;
  vsPro: boolean;
  winnerSide: 'PRO' | 'CROWD' | null;
  timestamp: number;
}

const NO_HIT_FASTEST_MS = 9999;

export default function BoardView() {
  const [stats, setStats] = useState<BoothStats>(() => loadBoothStats());
  const [lastMatch, setLastMatch] = useState<LastMatchFlash | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeBoothSync((msg: BoothSyncMessage) => {
      if (msg.type === 'STATS_UPDATED') {
        setStats(msg.stats);
        return;
      }

      if (msg.type === 'MATCH_COMPLETE') {
        if (msg.stats) {
          setStats(msg.stats);
        } else {
          setStats(loadBoothStats());
        }
        setLastMatch({
          winner: msg.winner,
          reactionMs: msg.reactionMs,
          baitStreak: msg.baitStreak,
          vsPro: msg.vsPro,
          winnerSide: msg.winnerSide,
          timestamp: msg.timestamp,
        });
      }
    });

    return unsubscribe;
  }, []);

  const totalVsPro = stats.proWins + stats.crowdWins;
  const proPercent =
    totalVsPro === 0 ? 50 : Math.round((stats.proWins / totalVsPro) * 100);
  const crowdPercent = 100 - proPercent;

  const fastestShots = stats.leaderboard
    .filter((entry) => entry.fastestMs > 0 && entry.fastestMs < NO_HIT_FASTEST_MS)
    .slice(0, 10);

  const topBaitStreaks = [...stats.leaderboard]
    .filter((entry) => entry.baitStreak > 0)
    .sort(
      (a, b) =>
        b.baitStreak - a.baitStreak ||
        a.fastestMs - b.fastestMs ||
        a.timestamp - b.timestamp,
    )
    .slice(0, 10);

  const kioskHref =
    typeof window !== 'undefined' ? window.location.pathname || '/' : '/';

  return (
    <div className="min-h-screen w-full bg-[#070B14] text-slate-100 flex flex-col justify-between px-6 py-5 lg:px-10 lg:py-6">
      {/* Overhead TV Header */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-cyan-500/25 pb-4">
        <div className="flex items-center gap-4">
          <span className="h-4 w-4 rounded-full bg-[#00AEEF] shadow-[0_0_18px_#00AEEF]" />
          <div>
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black tracking-[0.18em] text-white">
              SHUTTERBLINK // LIVE BOOTH BOARD
            </h1>
            <p className="text-xs sm:text-sm font-mono uppercase tracking-[0.22em] text-cyan-300/80 mt-0.5">
              {stats.liveProProfile
                ? `ACTIVE BENCHMARK: ${stats.liveProProfile.tag} (p50 ${Math.round(stats.liveProProfile.anchorReactionMs.p50)}ms)`
                : 'ACTIVE BENCHMARK: DEFAULT PRO BENCHMARK (p50 185ms)'}
            </p>
          </div>
        </div>

        <a
          href={kioskHref}
          className="inline-flex items-center gap-2.5 rounded-xl border border-[#00F0FF]/55 bg-cyan-950/50 hover:bg-cyan-900/60 px-4 py-2.5 text-xs sm:text-sm font-mono font-bold tracking-wider text-[#00F0FF] shadow-[0_0_20px_rgba(0,240,255,0.18)] transition"
        >
          <span className="h-2.5 w-2.5 rounded-full bg-[#00F0FF] animate-pulse" />
          OPEN KIOSK TAB TO PLAY
        </a>
      </header>

      <main className="flex-1 flex flex-col gap-5 py-5">
        {/* Live Last-Match Flash Card */}
        {lastMatch && (
          <section
            aria-label="Latest match result"
            className="rounded-2xl border border-[#00F0FF]/60 bg-gradient-to-r from-[#0A1428] via-[#0D1C36] to-[#0A1428] px-6 py-4 shadow-[0_0_36px_rgba(0,240,255,0.2)] flex flex-wrap items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3">
              <span className="rounded-md bg-[#00F0FF]/20 border border-[#00F0FF]/60 px-3 py-1 text-xs font-mono font-black tracking-widest text-[#00F0FF]">
                LATEST MATCH
              </span>
              <span className="text-xl sm:text-2xl font-black tracking-wide text-white">
                {lastMatch.winner}
              </span>
              {lastMatch.vsPro && lastMatch.winnerSide && (
                <span
                  className={`rounded px-2.5 py-0.5 text-xs font-mono font-bold ${
                    lastMatch.winnerSide === 'CROWD'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-sky-500/20 text-sky-300'
                  }`}
                >
                  {lastMatch.winnerSide === 'CROWD' ? 'CROWD POINT' : 'PRO POINT'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-6 text-sm sm:text-base font-mono">
              <span>
                FASTEST SHOT:{' '}
                <strong className="text-[#00F0FF]">
                  {lastMatch.reactionMs !== null ? `${lastMatch.reactionMs}ms` : '--'}
                </strong>
              </span>
              <span>
                BAIT STREAK:{' '}
                <strong className="text-[#FFB800]">{lastMatch.baitStreak}</strong>
              </span>
            </div>
          </section>
        )}

        {/* PRO vs CROWD Tug-of-War Progress Bar */}
        <section
          aria-label="Pro versus Crowd score"
          className="rounded-2xl border border-cyan-500/35 bg-[#0A1120] p-5 lg:p-6 shadow-[0_0_40px_rgba(0,174,239,0.12)]"
        >
          <div className="flex items-end justify-between mb-3">
            <div>
              <div className="text-xs font-mono uppercase tracking-[0.24em] text-[#00AEEF]">
                1P VS PRO AI SERIES
              </div>
              <div className="text-3xl sm:text-4xl font-black text-white">
                PRO <span className="text-[#00AEEF]">{stats.proWins}</span>
              </div>
            </div>

            <div className="text-center hidden sm:block">
              <div className="text-sm font-mono font-bold tracking-[0.25em] text-slate-300">
                PRO vs CROWD
              </div>
              <div className="text-xs font-mono text-slate-400">
                {totalVsPro === 0
                  ? 'Awaiting first 1P vs Pro AI match'
                  : `${totalVsPro} total matches`}
              </div>
            </div>

            <div className="text-right">
              <div className="text-xs font-mono uppercase tracking-[0.24em] text-[#00F0FF]">
                BOOTH CHALLENGERS
              </div>
              <div className="text-3xl sm:text-4xl font-black text-white">
                <span className="text-[#00F0FF]">{stats.crowdWins}</span> CROWD
              </div>
            </div>
          </div>

          <div className="h-6 w-full overflow-hidden rounded-full border border-slate-700 bg-slate-900 flex">
            <div
              style={{ width: `${proPercent}%` }}
              className="h-full bg-gradient-to-r from-[#0284C7] to-[#00AEEF] transition-all duration-500"
            />
            <div
              style={{ width: `${crowdPercent}%` }}
              className="h-full bg-gradient-to-r from-[#06B6D4] to-[#00F0FF] transition-all duration-500"
            />
          </div>
        </section>

        {/* Dual Ranking Columns */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 flex-1">
          {/* Top 10 Fastest Clean Shots */}
          <section
            aria-label="Top 10 Fastest Clean Shots"
            className="rounded-2xl border border-cyan-500/30 bg-[#0A1120] p-5 flex flex-col"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-3">
              <h2 className="text-lg sm:text-xl font-black tracking-wider text-[#00F0FF]">
                TOP 10 FASTEST CLEAN SHOTS
              </h2>
              <span className="text-xs font-mono text-slate-400">REACTION (MS)</span>
            </div>

            {fastestShots.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-10 text-center text-sm font-mono text-slate-400">
                No clean Rail-Beam hits recorded yet. Step up to the booth to set the pace!
              </div>
            ) : (
              <ol className="space-y-2 font-mono">
                {fastestShots.map((entry, idx) => (
                  <li
                    key={entry.id}
                    className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-sm sm:text-base ${
                      idx === 0
                        ? 'border-[#00F0FF]/60 bg-cyan-950/35 text-white'
                        : 'border-slate-800 bg-slate-900/55 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`w-8 text-center font-black ${
                          idx === 0 ? 'text-[#00F0FF]' : 'text-slate-400'
                        }`}
                      >
                        #{idx + 1}
                      </span>
                      <span className="font-bold tracking-wide">{entry.tag}</span>
                      {entry.vsProWon && (
                        <span className="rounded bg-amber-500/20 border border-amber-400/50 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                          BEAT PRO
                        </span>
                      )}
                    </div>
                    <span className="font-black text-lg text-[#00F0FF]">
                      {entry.fastestMs}ms
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* Top Bait Streaks */}
          <section
            aria-label="Top Bait Streaks"
            className="rounded-2xl border border-amber-500/30 bg-[#0A1120] p-5 flex flex-col"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-3">
              <h2 className="text-lg sm:text-xl font-black tracking-wider text-[#FFB800]">
                TOP BAIT STREAKS
              </h2>
              <span className="text-xs font-mono text-slate-400">CONSECUTIVE BAITS</span>
            </div>

            {topBaitStreaks.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-10 text-center text-sm font-mono text-slate-400">
                No Runner bait streaks recorded yet. Jiggle or Holo-Decoy the Anchor to rank!
              </div>
            ) : (
              <ol className="space-y-2 font-mono">
                {topBaitStreaks.map((entry, idx) => (
                  <li
                    key={`${entry.id}-bait`}
                    className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-sm sm:text-base ${
                      idx === 0
                        ? 'border-[#FFB800]/60 bg-amber-950/30 text-white'
                        : 'border-slate-800 bg-slate-900/55 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`w-8 text-center font-black ${
                          idx === 0 ? 'text-[#FFB800]' : 'text-slate-400'
                        }`}
                      >
                        #{idx + 1}
                      </span>
                      <span className="font-bold tracking-wide">{entry.tag}</span>
                    </div>
                    <span className="font-black text-lg text-[#FFB800]">
                      {entry.baitStreak} BAITS
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </main>

      <footer className="border-t border-slate-800/80 pt-3 text-center text-xs text-slate-400">
        SHUTTERBLINK is an independent fan/hackathon project and is not endorsed by Riot Games.
      </footer>
    </div>
  );
}
