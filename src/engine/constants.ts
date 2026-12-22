export const FIXED_DT_MS = 1000 / 60;          // 16.6667 ms (60 Hz)
export const ROUND_DURATION_MS = 8000;         // Standard round clock
export const MATCH_POINT_DURATION_MS = 6500;   // Sudden death (2-2 in Bo5)
export const BLITZ_ROUND_DURATION_MS = 6000;   // Rapid-Queue Blitz mode

// Normalized horizontal coordinates [0.0, 1.0]
export const GAP_START_X = 0.36;               // Left cover edge
export const GAP_END_X = 0.64;                 // Right safe zone edge
export const SIGHTLINE_X = 0.50;               // Anchor vertical Rail-Beam line
export const ARENA_REF_WIDTH_PX = 1280;        // Reference width for deterministic missDistancePx

// Runner actions & timings (ms)
export const JIGGLE_PEAK_MS = 120;             // Outward shoulder peek duration
export const JIGGLE_TOTAL_MS = 260;            // 120ms out + 140ms snap back
export const JIGGLE_COOLDOWN_MS = 700;         // Cooldown starting on jiggle trigger
export const JIGGLE_PEAK_X = 0.435;            // Peak center X during jiggle (never crosses SIGHTLINE_X)
export const JIGGLE_SHOULDER_HALF_WIDTH = 0.061; // Peak leading edge = 0.496 (5px shy of 0.500)

export const SWING_DURATION_MS = 320;          // Non-cancelable sprint from 0.36 to 0.64
export const RUNNER_CORE_HALF_WIDTH = 0.065;   // Core hits SIGHTLINE_X during swing t in [86ms, 234ms]

export const DECOY_DURATION_MS = 420;          // Holo-Decoy transit across gap (1 charge/round)
export const SCRAMBLE_DURATION_MS = 350;       // Optic-scramble pulse duration

// Replay, Match & Booth timings
export const REPLAY_BUFFER_CAPACITY = 90;      // 1.5s @ 60 Hz
export const KILLCAM_PRE_FRAMES = 36;          // 0.6s pre-shot
export const KILLCAM_POST_FRAMES = 18;         // 0.3s post-shot
export const KILLCAM_SPEED = 0.15;             // 0.15x playback speed
export const KILLCAM_DURATION_MS = 1500;       // Fixed 1.5s wall-clock killcam phase
export const ROLE_SWAP_BANNER_MS = 1400;       // 1.4s role swap banner
export const IDLE_ATTRACT_TIMEOUT_MS = 15000;  // 15s idle before Attract Bot
export const BO5_WIN_TARGET = 3;
export const BLITZ_WIN_TARGET = 2;
