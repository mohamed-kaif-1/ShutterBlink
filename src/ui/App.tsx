export default function App() {
  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col justify-between px-6 py-8">
      <header className="flex items-center justify-between border-b border-cyan-500/20 pb-4">
        <div className="flex items-center gap-3">
          <span className="h-3 w-3 rounded-full bg-[#00AEEF] shadow-[0_0_12px_#00AEEF]" />
          <h1 className="text-2xl font-black tracking-[0.22em] text-white">
            SHUTTERBLINK
          </h1>
        </div>
        <span className="text-xs font-mono uppercase tracking-widest text-cyan-300/80">
          One Bullet Tactical Duel
        </span>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center text-center py-12">
        <div className="max-w-xl rounded-xl border border-cyan-500/30 bg-slate-950/70 p-8 shadow-[0_0_40px_rgba(0,174,239,0.12)]">
          <p className="text-xs font-mono uppercase tracking-[0.25em] text-[#00AEEF] mb-3">
            Anchor vs Runner
          </p>
          <h2 className="text-3xl font-extrabold tracking-tight text-white mb-4">
            Hold the Shutter Gap
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            One Rail-Beam charge per round. Read the Jiggle Bait, ignore the Holo-Pulse,
            and fire on the Full Swing.
          </p>
        </div>
      </main>

      <footer className="border-t border-slate-800/80 pt-4 text-center text-xs text-slate-400">
        SHUTTERBLINK is an independent fan/hackathon project and is not endorsed by Riot Games.
      </footer>
    </div>
  );
}
