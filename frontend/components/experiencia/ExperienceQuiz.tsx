"use client";

/**
 * Question screen — pixel-faithful to Figma "Nueva Misión V1"
 * (Galiverso file Ww9qZgpgSDNvACeaeyhWmw, node 12183:18285):
 *
 * - Visual area 430×387 on WHITE, image object-cover full-bleed
 * - Timer: 86px ring centered on the seam (y=387), Radio Canada Big Bold 18 in GaliGreen
 * - Question: Radio Canada Big SemiBold 24, white, keyword in GaliGreen, width 285
 * - Milestone bar 408×67: segmented track, flags at 15/30 + prize at 75, "N" bubble
 * - Options: WHITE pills 368px, radius 15, hard shadow -1px 3px 0 #2e383f,
 *   Space Grotesk SemiBold 21 in #0e1012
 *
 * Behavior (per Diego + real platform): global 02:00 match timer that NEVER
 * pauses; correct answer advances IMMEDIATELY (brief green flash + tone);
 * wrong answer locks the screen for 5 seconds (the real penalty is the
 * match time lost) with countdown 5→1.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { ImageMatch, PlatformQuestion } from "@/lib/api";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export interface QuizQuestion {
  question: PlatformQuestion;
  image: ImageMatch | null;
  photoOnly: boolean;
}

export interface QuizResult {
  correct: number;
  answered: number;
  total: number;
  elapsedSeconds: number;
}

const MATCH_SECONDS = 120;
const WRONG_PENALTY_SECONDS = 5;
const CORRECT_FLASH_MS = 400;
const MILESTONES = [15, 30];
const PRIZE_AT = 75;
const SEGMENTS = 25;

type Phase = "answering" | "correct-flash" | "wrong-penalty";

export function imageUrl(fileId: string) {
  return `${API_BASE}/images/${fileId}`;
}

export function ExperienceQuiz({
  questions,
  onFinish,
  onExit,
}: {
  questions: QuizQuestion[];
  onFinish: (r: QuizResult) => void;
  onExit: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>("answering");
  const [picked, setPicked] = useState<number | null>(null);
  const [points, setPoints] = useState(0);
  const [answered, setAnswered] = useState(0);
  const [timeLeft, setTimeLeft] = useState(MATCH_SECONDS);
  const [penaltyLeft, setPenaltyLeft] = useState(WRONG_PENALTY_SECONDS);
  const [imgLoaded, setImgLoaded] = useState(false);
  const finishedRef = useRef(false);
  const pointsRef = useRef(0);
  const answeredRef = useRef(0);

  const current = questions[index];
  const correctIndex = useMemo(
    () => current?.question.options.findIndex((o) => o.isValid) ?? -1,
    [current]
  );

  // Preload every mission image up-front so photos never pop in mid-game
  useEffect(() => {
    questions.forEach((q) => {
      if (q.image) {
        const img = new window.Image();
        img.src = imageUrl(q.image.img_file_id);
      }
    });
  }, [questions]);

  useEffect(() => {
    setImgLoaded(false);
  }, [index]);

  const finish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onFinish({
      correct: pointsRef.current,
      answered: answeredRef.current,
      total: questions.length,
      elapsedSeconds: MATCH_SECONDS,
    });
  };

  // Global match timer — never pauses (losing 5s on a wrong answer IS the penalty)
  useEffect(() => {
    const t = setInterval(() => {
      setTimeLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (timeLeft === 0) finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeLeft]);

  const advance = () => {
    if (index + 1 >= questions.length) {
      if (!finishedRef.current) {
        finishedRef.current = true;
        onFinish({
          correct: pointsRef.current,
          answered: answeredRef.current,
          total: questions.length,
          elapsedSeconds: MATCH_SECONDS - timeLeft,
        });
      }
    } else {
      setIndex((i) => i + 1);
      setPicked(null);
      setPhase("answering");
    }
  };

  // Wrong-answer penalty: 5s locked with countdown, then advance
  useEffect(() => {
    if (phase !== "wrong-penalty") return;
    setPenaltyLeft(WRONG_PENALTY_SECONDS);
    const tick = setInterval(() => setPenaltyLeft((c) => Math.max(0, c - 1)), 1000);
    const t = setTimeout(advance, WRONG_PENALTY_SECONDS * 1000);
    return () => {
      clearInterval(tick);
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, index]);

  // Correct answer: brief green flash, then advance immediately
  useEffect(() => {
    if (phase !== "correct-flash") return;
    const t = setTimeout(advance, CORRECT_FLASH_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, index]);

  const pick = (i: number) => {
    if (phase !== "answering") return;
    setPicked(i);
    setAnswered((a) => {
      answeredRef.current = a + 1;
      return a + 1;
    });
    if (i === correctIndex) {
      setPoints((p) => {
        pointsRef.current = p + 1;
        return p + 1;
      });
      playCorrectTone();
      setPhase("correct-flash");
    } else {
      setPhase("wrong-penalty");
    }
  };

  if (!current) return null;

  const q = current.question;
  const text = q.text.es || q.text.en || "";
  const mm = String(Math.floor(timeLeft / 60));
  const ss = String(timeLeft % 60).padStart(2, "0");
  const dishName = current.image?.dish_name;
  const hasImage = Boolean(current.image);

  // Layout per the chosen Figma variant: LIGHT canvas, image floating on it,
  // dark rounded-top panel from PANEL_TOP down with a notch holding the timer.
  const PANEL_TOP = 400;

  return (
    <div className="relative h-full w-full overflow-hidden" style={{ background: "#F0F2F5" }}>
      {/* Visual area: light canvas, image full-bleed cover */}
      <div className="absolute left-0 top-0" style={{ width: 430, height: PANEL_TOP, background: "#F0F2F5" }}>
        {hasImage && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl(current.image!.img_file_id)}
            alt={current.photoOnly ? "¿Qué plato es?" : dishName ?? ""}
            className="h-full w-full object-cover"
            onLoad={() => setImgLoaded(true)}
            style={{
              opacity: imgLoaded ? (phase === "wrong-penalty" ? 0.35 : 1) : 0,
              transition: "opacity 350ms ease",
            }}
          />
        )}
        {phase === "wrong-penalty" && <PenaltyOverlay secondsLeft={penaltyLeft} />}
      </div>

      {/* Exit — discreet, top-left over the visual */}
      <button
        onClick={onExit}
        className="absolute left-3 top-3 z-20 rounded-full px-3 py-1 text-xs"
        style={{ background: "rgba(10, 11, 12, 0.55)", color: "var(--white)" }}
      >
        Salir
      </button>

      {/* Dark rounded-top panel */}
      <div
        className="absolute left-0 w-full"
        style={{ top: PANEL_TOP, bottom: 0, background: "var(--neutral-02)", borderRadius: "24px 24px 0 0" }}
      />

      {/* Timer notch: light circle carving the panel edge, ring inside */}
      <div
        className="absolute left-1/2 -translate-x-1/2 rounded-full"
        style={{ top: PANEL_TOP - 51, width: 102, height: 102, background: "#F0F2F5" }}
      />
      <div className="absolute left-1/2 -translate-x-1/2" style={{ top: PANEL_TOP - 43, width: 86, height: 86 }}>
        <TimerRing seconds={timeLeft} totalSeconds={MATCH_SECONDS} label={`${mm}:${ss}`} />
      </div>

      {/* Question: RCB SemiBold 24, white, centered, max ~64 chars in 2 lines */}
      <p
        className="absolute text-center"
        style={{
          left: "50%",
          transform: "translateX(-50%)",
          top: PANEL_TOP + 58,
          width: 350,
          fontFamily: "var(--font-display)",
          fontWeight: 600,
          fontSize: 24,
          lineHeight: 1.15,
          letterSpacing: "-0.24px",
          color: "var(--white)",
        }}
      >
        <HighlightedQuestion text={text} highlight={current.photoOnly ? "plato" : dishName} />
      </p>

      {/* Milestone bar: dark inset inside the panel */}
      <div className="absolute" style={{ left: "50%", transform: "translateX(-50%)", top: PANEL_TOP + 148, width: 350, height: 52 }}>
        <MilestoneBar points={points} />
      </div>

      {/* Options: white pills 368px, radius 15, hard shadow, SG SemiBold 21 */}
      <div className="absolute left-1/2 flex -translate-x-1/2 flex-col" style={{ top: PANEL_TOP + 240, width: 368, gap: 12 }}>
        {q.options.map((opt, i) => {
          const label = opt.text.es || opt.text.en || "";
          let bg = "var(--white)";
          let color = "var(--neutral-01)";
          let shadow = "-1px 3px 0px 0px #2e383f";
          if (phase !== "answering") {
            if (i === correctIndex) {
              bg = "var(--success)";
              color = "var(--white)";
              shadow = "-1px 3px 0px 0px #14532d";
            } else if (i === picked) {
              bg = "var(--error)";
              color = "var(--white)";
              shadow = "-1px 3px 0px 0px #7f1d1d";
            }
          }
          return (
            <button
              key={i}
              onClick={() => pick(i)}
              disabled={phase !== "answering"}
              className="w-full text-center"
              style={{
                borderRadius: 15,
                background: bg,
                color,
                boxShadow: shadow,
                padding: "12px 32px",
                fontFamily: "var(--font-body)",
                fontWeight: 600,
                fontSize: 21,
                lineHeight: "normal",
                transition: "background 150ms",
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------

function TimerRing({ seconds, totalSeconds, label }: { seconds: number; totalSeconds: number; label: string }) {
  const R = 38;
  const C = 2 * Math.PI * R;
  const frac = seconds / totalSeconds;
  return (
    <div className="relative" style={{ width: 86, height: 86 }}>
      <svg width="86" height="86" viewBox="0 0 86 86" aria-hidden="true">
        <circle cx="43" cy="43" r="42" fill="var(--neutral-01)" />
        <circle cx="43" cy="43" r={R} fill="none" stroke="var(--neutral-03)" strokeWidth="5" />
        <circle
          cx="43"
          cy="43"
          r={R}
          fill="none"
          stroke="var(--g-brand)"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={C}
          strokeDashoffset={C * (1 - frac)}
          transform="rotate(-90 43 43)"
          style={{ transition: "stroke-dashoffset 1s linear" }}
        />
      </svg>
      <span
        className="absolute inset-0 flex items-center justify-center"
        style={{
          fontFamily: "var(--font-display)",
          fontWeight: 700,
          fontSize: 18,
          color: "var(--g-brand)",
        }}
      >
        {label}
      </span>
    </div>
  );
}

/**
 * Segmented milestone bar (Figma fb1 variant, 350×52): near-black inset
 * container inside the dark panel; ~25 segments filled light blue up to the
 * GaliTicket threshold (30) and GaliGreen beyond it; flag badges at 15/30,
 * prize badge at the right edge (75); small white "N" bubble with square tail
 * riding on top of the current position.
 */
function MilestoneBar({ points }: { points: number }) {
  const pct = Math.min(1, points / PRIZE_AT);
  return (
    <div
      className="relative h-full w-full"
      style={{ background: "var(--neutral-01)", borderRadius: 14 }}
    >
      {/* Track segments */}
      <div className="absolute flex items-center" style={{ left: 12, right: 44, top: 16, height: 7, gap: 2 }}>
        {Array.from({ length: SEGMENTS }, (_, i) => {
          const segPoints = ((i + 1) / SEGMENTS) * PRIZE_AT;
          const filled = segPoints <= points;
          const color = !filled
            ? "#1C262D"
            : segPoints <= 30
              ? "#A8D8EA"
              : "var(--g-brand)";
          return <span key={i} className="h-full flex-1 rounded-[2px]" style={{ background: color }} />;
        })}
      </div>

      {/* Milestone flags at 15 and 30 */}
      {MILESTONES.map((m) => {
        const reached = points >= m;
        return (
          <div
            key={m}
            className="absolute flex flex-col items-center"
            style={{ left: `calc(12px + ${(m / PRIZE_AT) * 100}% * 0.84)`, top: 8, transform: "translateX(-50%)" }}
          >
            <span
              className="flex items-center justify-center rounded-full"
              style={{
                width: 24,
                height: 24,
                background: "var(--neutral-02)",
                border: `1.5px solid ${reached ? "var(--success)" : "#2E383F"}`,
              }}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={reached ? "var(--white)" : "var(--text-muted)"} strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M5 21V4h11l-2 4 2 4H7" />
              </svg>
            </span>
            <span className="text-[9px] mono-num" style={{ color: "var(--text-muted)" }}>{m}</span>
          </div>
        );
      })}

      {/* Prize badge at the right edge (75) */}
      <div className="absolute flex flex-col items-center" style={{ right: 8, top: 8 }}>
        <span
          className="flex items-center justify-center rounded-full"
          style={{ width: 24, height: 24, background: "var(--neutral-02)", border: "1.5px solid #2E383F" }}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 11h16v9H4zM2 7h20v4H2zM12 7v13" />
          </svg>
        </span>
        <span className="text-[9px] mono-num" style={{ color: "var(--text-muted)" }}>{PRIZE_AT}</span>
      </div>

      {/* Current points bubble (white, dark text, square tail) */}
      <div
        className="absolute"
        style={{ left: `calc(12px + ${pct * 100}% * 0.84)`, top: -22, transform: "translateX(-50%)" }}
      >
        <div className="relative flex flex-col items-center">
          <span
            className="flex items-center justify-center"
            style={{
              minWidth: 30,
              padding: "1px 7px",
              background: "var(--white)",
              borderRadius: 9,
              fontFamily: "var(--font-display)",
              fontWeight: 600,
              fontSize: 14,
              color: "#1b1f22",
            }}
          >
            {points}
          </span>
          <span
            style={{
              width: 8,
              height: 8,
              background: "var(--white)",
              transform: "rotate(45deg) translateY(-4px)",
              borderRadius: 2,
            }}
          />
        </div>
      </div>
    </div>
  );
}

function PenaltyOverlay({ secondsLeft }: { secondsLeft: number }) {
  const dots = Array.from({ length: 10 }, (_, i) => {
    const angle = (i / 10) * 2 * Math.PI;
    return { x: 50 + 38 * Math.cos(angle), y: 50 + 38 * Math.sin(angle) };
  });
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center">
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {dots.map((d, i) => (
          <circle key={i} cx={d.x} cy={d.y} r="1.6" fill="var(--error)" opacity="0.85" />
        ))}
      </svg>
      <span
        className="text-6xl font-bold mono-num"
        style={{ color: "var(--neutral-01)", fontFamily: "var(--font-display)" }}
      >
        {secondsLeft}
      </span>
    </div>
  );
}

function HighlightedQuestion({ text, highlight }: { text: string; highlight?: string | null }) {
  if (!highlight) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(highlight.toLowerCase());
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <span style={{ color: "var(--g-brand)" }}>{text.slice(idx, idx + highlight.length)}</span>
      {text.slice(idx + highlight.length)}
    </>
  );
}

function playCorrectTone() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    [523.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + i * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.12, now + i * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.09 + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.3);
    });
    setTimeout(() => ctx.close(), 800);
  } catch {
    // audio no disponible: el feedback visual basta
  }
}
