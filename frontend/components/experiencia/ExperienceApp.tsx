"use client";

/**
 * Mockup "Experiencia Galilei" — interactive preview of the game platform fed
 * with the client's REAL Codex content. Visual canon: Figma "Galiverso ·
 * Galilei Learning" (Ww9qZgpgSDNvACeaeyhWmw), frames "Home Page 1.3"
 * (12045:24732) and "Nueva Misión V1" (12183:18285). Brand assets exported
 * from that file live in /public/experiencia/.
 *
 * Bottom nav: Premios · Inicio · Oráculo · Lotería (4 items). The Gali
 * mascot hexagon that floats above the nav is now the mission entry point
 * (reuses the same button mechanism that used to open the Oráculo); the
 * Oráculo moved into the nav row as a plain icon (Diego, 2026-07-22).
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  getPhotoQuiz,
  listBatches,
  type ImageMatch,
  type PlatformQuestion,
} from "@/lib/api";
import { ExperienceQuiz, imageUrl, type QuizQuestion, type QuizResult } from "./ExperienceQuiz";
import { ExperienceOracle } from "./ExperienceOracle";

type Screen = "home" | "quiz" | "endgame" | "oracle" | "premios" | "loteria";

interface Mission {
  id: string;
  title: string;
  questions: QuizQuestion[];
  image: ImageMatch | null;
}

const DEMO_GOAL = 8;
const DEMO_CURRENT = 5;
const DEMO_TICKETS = 1;
const PHOTO_ROUND_SIZE = 5;

export function ExperienceApp({
  clientId,
  clientDisplayName,
}: {
  clientId: string;
  clientDisplayName: string;
}) {
  const [screen, setScreen] = useState<Screen>("home");
  const [missions, setMissions] = useState<Mission[]>([]);
  const [missionIndex, setMissionIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<QuizResult | null>(null);

  const loadMissions = useCallback(async () => {
    setLoading(true);
    try {
      const [batches, photo] = await Promise.all([
        listBatches(clientId).catch(() => []),
        getPhotoQuiz(clientId, PHOTO_ROUND_SIZE).catch(() => null),
      ]);

      // Cada batch aprobado es una misión seleccionable independiente — antes
      // se mezclaban todas en una sola sesión y no había forma de elegir cuál
      // jugar para probarla (Diego, 2026-07-22).
      const approved = batches.filter((b) => b.status === "reviewed");
      const fromBatches: Mission[] = approved.map((b, bi) => {
        const qs: QuizQuestion[] = [];
        try {
          const parsed: PlatformQuestion[] = JSON.parse(b.output);
          const matchByPosition = new Map<number, ImageMatch>(
            (b.image_matches || []).map((m) => [m.question_id, m])
          );
          parsed.forEach((q, i) => {
            qs.push({
              question: q,
              image: matchByPosition.get(i + 1) ?? null,
              photoOnly: false,
            });
          });
        } catch {
          // batch con output editado a mano inválido: se omite del demo
        }
        return {
          id: b.id,
          title: b.config.title?.trim() || `Misión ${bi + 1}`,
          questions: qs,
          image: qs.find((q) => q.image)?.image ?? null,
        };
      });

      const photoQs: QuizQuestion[] = (photo?.questions ?? []).map((q, i) => ({
        question: q,
        image: photo!.image_matches[i] ?? null,
        photoOnly: true,
      }));

      const result: Mission[] = [...fromBatches];
      if (photoQs.length > 0) {
        result.push({
          id: "photo-round",
          title: "¿Qué plato es?",
          questions: photoQs,
          image: photoQs.find((q) => q.image)?.image ?? null,
        });
      }

      setMissions(result);
      setMissionIndex((prev) => Math.min(prev, Math.max(0, result.length - 1)));
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  useEffect(() => {
    loadMissions();
  }, [loadMissions]);

  const activeMission = missions[missionIndex] ?? null;
  const missionReady = !!activeMission && activeMission.questions.length > 0;

  const startMission = () => {
    setResult(null);
    setScreen("quiz");
  };

  return (
    <div
      className="flex min-h-dvh items-center justify-center py-6"
      style={{ background: "var(--neutral-00)" }}
    >
      <div className="flex flex-col items-center gap-3">
        <p className="kicker">
          Experiencia · {clientDisplayName} ·{" "}
          <Link href={`/codex/${clientId}`} style={{ color: "var(--text-tertiary)" }}>
            volver al Codex
          </Link>
        </p>

        {/* Phone frame — 430×932 per Figma */}
        <div
          className="relative flex flex-col overflow-hidden rounded-3xl"
          style={{
            width: 430,
            height: 932,
            background: "var(--neutral-01)",
            border: "1px solid var(--n09-a12)",
          }}
        >
          {/* Screen body */}
          <div className="min-h-0 flex-1 overflow-hidden">
            {screen === "home" && (
              <HomeScreen
                clientId={clientId}
                clientDisplayName={clientDisplayName}
                loading={loading}
                missions={missions}
                missionIndex={missionIndex}
                onSelectMission={setMissionIndex}
              />
            )}
            {screen === "quiz" && (
              <ExperienceQuiz
                questions={activeMission?.questions ?? []}
                onFinish={(r) => {
                  setResult(r);
                  setScreen("endgame");
                }}
                onExit={() => setScreen("home")}
              />
            )}
            {screen === "endgame" && result && (
              <EndGameScreen
                result={result}
                onRestart={() => {
                  setResult(null);
                  setScreen("quiz");
                }}
                onHome={() => setScreen("home")}
              />
            )}
            {screen === "oracle" && (
              <div className="flex h-full flex-col overflow-hidden pb-[81px]">
                <ExperienceOracle clientId={clientId} clientDisplayName={clientDisplayName} />
              </div>
            )}
            {screen === "premios" && (
              <div className="h-full overflow-y-auto no-scrollbar pb-[130px]">
                <RewardsScreen clientDisplayName={clientDisplayName} />
              </div>
            )}
            {screen === "loteria" && (
              <div className="h-full overflow-y-auto no-scrollbar pb-[130px]">
                <TicketsScreen />
              </div>
            )}
          </div>

          {/* Bottom menu + nav (hidden during quiz/endgame) — Figma Home 1.3.
              In the oracle, only the 4-item nav renders (compact): the Gali
              hexagon/QR band would sit on top of the chat input. */}
          {screen !== "quiz" && screen !== "endgame" && (
            <BottomMenu
              active={screen}
              compact={screen === "oracle"}
              missionReady={missionReady}
              missionLoading={loading}
              onNav={(s) => setScreen(s)}
              onGali={startMission}
            />
          )}
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------
// Bottom menu — réplica de la app real: barra de 4 ítems con el hexágono
// de Gali montado encima (solapando el borde superior) y la racha debajo.
// El hexágono inicia la misión. Sin banda separada y sin botón QR.
// ----------------------------------------------------------------------

function BottomMenu({
  active,
  compact,
  missionReady,
  missionLoading,
  onNav,
  onGali,
}: {
  active: Screen;
  compact?: boolean;
  missionReady: boolean;
  missionLoading: boolean;
  onNav: (s: Screen) => void;
  onGali: () => void;
}) {
  const missionDisabled = missionLoading || !missionReady;
  return (
    <div className="absolute bottom-0 left-0 z-20 w-full" style={{ height: compact ? 81 : 155 }}>
      {/* 4-item nav — Premios · Inicio · [hex] · Oráculo · Lotería */}
      <nav className="absolute bottom-0 left-0 flex w-full items-start" style={{ height: 81, background: "var(--neutral-02)" }}>
        <NavItem
          label="Premios"
          icon="/experiencia/icon-premios.svg"
          active={active === "premios"}
          onClick={() => onNav("premios")}
        />
        <NavItem
          label="Inicio"
          icon="/experiencia/icon-home.svg"
          active={active === "home"}
          onClick={() => onNav("home")}
          center
        />
        {/* Hueco central para el hexágono de Gali */}
        {!compact && <div style={{ width: 120, flexShrink: 0 }} aria-hidden />}
        <NavItem
          label="Oráculo"
          icon="/experiencia/icon-oraculo.svg"
          active={active === "oracle"}
          onClick={() => onNav("oracle")}
        />
        <NavItem
          label="Lotería"
          icon="/experiencia/icon-loteria.svg"
          active={active === "loteria"}
          onClick={() => onNav("loteria")}
        />
      </nav>

      {/* Gali hexagon over the bar — inicia la misión (como en la app real) */}
      {!compact && (
        <>
          <button
            onClick={onGali}
            disabled={missionDisabled}
            className="absolute left-1/2 -translate-x-1/2 disabled:opacity-60"
            style={{ bottom: 40, width: 155, height: 104 }}
            aria-label="Iniciar Misión"
            title="Iniciar Misión"
          >
            <Image src="/experiencia/hex-badge-outer.svg" alt="" fill className="object-contain" unoptimized />
            <span className="absolute left-1/2 top-1/2 block -translate-x-1/2 -translate-y-1/2" style={{ width: 124, height: 96 }}>
              <Image src="/experiencia/gali-mascota.png" alt="Gali" fill className="object-contain" unoptimized />
            </span>
            {/* Notification bubble */}
            <span className="absolute" style={{ right: -6, top: -4, width: 36, height: 42 }}>
              <Image src="/experiencia/noti-flame.svg" alt="" fill className="object-contain" unoptimized />
              <span
                className="absolute inset-0 flex items-center justify-center pt-2"
                style={{ fontFamily: "var(--font-display)", fontWeight: 600, fontSize: 20, color: "var(--white)" }}
              >
                4
              </span>
            </span>
          </button>
          {/* Streak mini-bar debajo del hexágono, sobre la barra */}
          <div
            className="absolute flex items-center justify-center"
            style={{
              left: "50%",
              transform: "translateX(-50%)",
              bottom: 12,
              width: 129,
              height: 22,
              borderRadius: 10,
              backgroundImage: "linear-gradient(-32deg, #1b1b21 0%, #292f36 100%)",
            }}
          >
            <div className="flex gap-[1px] overflow-hidden rounded-full" style={{ width: 114, height: 6 }}>
              {Array.from({ length: 7 }, (_, i) => (
                <span key={i} className="h-full flex-1" style={{ background: i < 4 ? "var(--error)" : "#46282d" }} />
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function NavItem({
  label,
  icon,
  active,
  onClick,
  center,
}: {
  label: string;
  icon: string;
  active: boolean;
  onClick: () => void;
  center?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className="flex flex-1 flex-col items-center gap-1"
      style={{ paddingTop: center ? 12 : 8, opacity: active ? 1 : 0.75 }}
    >
      <span className="relative block" style={{ width: 28, height: 28 }}>
        <Image src={icon} alt="" fill className="object-contain" unoptimized style={active ? undefined : { filter: "grayscale(1) brightness(0.9)" }} />
      </span>
      <span
        style={{
          fontFamily: "var(--font-body)",
          fontWeight: 500,
          fontSize: 15,
          lineHeight: 1.3,
          color: active ? "var(--g-brand)" : "var(--white)",
        }}
      >
        {label}
      </span>
    </button>
  );
}

// ----------------------------------------------------------------------
// Home — Figma "Home Page 1.3"
// ----------------------------------------------------------------------

function ClientLogo({ clientId, clientDisplayName }: { clientId: string; clientDisplayName: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span
        style={{
          fontFamily: "var(--font-display)",
          fontWeight: 600,
          fontSize: 24,
          letterSpacing: "-0.24px",
          color: "var(--white)",
        }}
      >
        {clientDisplayName}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/experiencia/logos/${clientId}.png`}
      alt={clientDisplayName}
      onError={() => setFailed(true)}
      style={{ height: 34, maxWidth: 200, objectFit: "contain", objectPosition: "left center" }}
    />
  );
}

function HomeScreen({
  clientId,
  clientDisplayName,
  loading,
  missions,
  missionIndex,
  onSelectMission,
}: {
  clientId: string;
  clientDisplayName: string;
  loading: boolean;
  missions: Mission[];
  missionIndex: number;
  onSelectMission: (i: number) => void;
}) {
  const pct = Math.min(1, DEMO_CURRENT / DEMO_GOAL);
  const mission = missions[missionIndex] ?? null;
  const missionReady = !!mission && mission.questions.length > 0;
  const canCycle = missions.length > 1;
  const goTo = (i: number) => onSelectMission((i + missions.length) % missions.length);
  return (
    <div className="relative h-full w-full overflow-hidden" style={{ background: "var(--neutral-01)" }}>
      {/* Top stats: client logo + ticket counter */}
      <div className="absolute flex items-center justify-between" style={{ left: 20, right: 20, top: 32 }}>
        <ClientLogo clientId={clientId} clientDisplayName={clientDisplayName} />
        <span className="flex items-center gap-1.5">
          <span className="relative block" style={{ width: 22, height: 17 }}>
            <Image src="/experiencia/icon-ticket.svg" alt="Tickets" fill className="object-contain" unoptimized />
          </span>
          <span style={{ fontFamily: "var(--font-display)", fontWeight: 600, fontSize: 24, color: "var(--white)" }}>
            {DEMO_TICKETS}
          </span>
        </span>
      </div>

      {/* Objetivo block */}
      <div className="absolute" style={{ left: 21, top: 96, width: 387 }}>
        <p style={{ fontFamily: "var(--font-body)", fontWeight: 500, fontSize: 12, lineHeight: 1.3, color: "var(--white)" }}>
          Objetivo
        </p>
        <p style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 36, lineHeight: 1.15, letterSpacing: "-0.36px", color: "var(--g-brand)", margin: 0 }}>
          {DEMO_GOAL} Ventas
        </p>
        <p style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 36, lineHeight: 1.15, letterSpacing: "-0.36px", color: "var(--white)", margin: 0 }}>
          {clientDisplayName}
        </p>

        {/* Progress panel */}
        <div className="relative mt-4 rounded-2xl px-4 pb-4 pt-5" style={{ background: "var(--neutral-02)" }}>
          {/* Gold tier chip */}
          <span
            className="absolute right-3 top-3 rounded-full px-3 py-1 text-[11px] font-semibold"
            style={{ background: "var(--warning-a12)", color: "var(--warning)", border: "1px solid var(--warning)" }}
          >
            ORO
          </span>
          {/* Current bubble */}
          <div className="relative mb-2" style={{ height: 34 }}>
            <div className="absolute flex flex-col items-center" style={{ left: `calc(${pct * 100}% - 16px)` }}>
              <span
                style={{
                  minWidth: 40,
                  textAlign: "center",
                  padding: "3px 8px",
                  background: "var(--white)",
                  borderRadius: 10,
                  fontFamily: "var(--font-display)",
                  fontWeight: 600,
                  fontSize: 16,
                  color: "#1b1f22",
                }}
              >
                {DEMO_CURRENT}
              </span>
              <span style={{ width: 9, height: 9, background: "var(--white)", transform: "rotate(45deg) translateY(-4px)", borderRadius: 2 }} />
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex-1 rounded-3xl p-[3px]" style={{ background: "#2d4203" }}>
              <div className="h-[6px] rounded-full" style={{ width: `${pct * 100}%`, background: "var(--g-brand)" }} />
            </div>
            <span
              className="rounded-full px-3 py-1"
              style={{ background: "var(--neutral-01)", fontFamily: "var(--font-body)", fontWeight: 700, fontSize: 20, color: "var(--g-brand)" }}
            >
              {DEMO_GOAL}
            </span>
          </div>
        </div>
      </div>

      {/* Mission visual — full-bleed with dark gradients. Se inicia desde
          el hexágono de Gali en el nav inferior; el carrusel solo elige
          cuál misión queda activa (Diego, 2026-07-22: necesita poder
          escoger cuál probar en vez de que todas se mezclen). */}
      <div className="absolute left-0 w-full" style={{ top: 330, height: 420 }}>
        {mission?.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imageUrl(mission.image.img_file_id)} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="h-full w-full" style={{ background: "var(--neutral-02)" }} />
        )}
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              "linear-gradient(180deg, rgb(16,16,16) 6%, rgba(12,12,12,0.78) 24%, rgba(0,0,0,0) 53%), linear-gradient(180deg, rgba(0,0,0,0) 52%, rgba(12,12,12,0.78) 73%, rgb(16,16,16) 97%)",
          }}
        />
        {/* Mission label */}
        <div className="absolute left-0 top-6 w-full text-center">
          <p style={{ fontFamily: "var(--font-display)", fontWeight: 600, fontSize: 22, color: "var(--white)", margin: 0 }}>
            {loading ? "Cargando…" : mission ? mission.title : "Sin misiones"}
          </p>
          <p style={{ fontFamily: "var(--font-body)", fontSize: 13, color: "var(--text-secondary)", margin: 0 }}>
            {loading
              ? ""
              : missionReady
                ? `${mission!.questions.length} preguntas`
                : "Sin contenido aprobado — marca un batch como revisado en el Codex"}
          </p>
        </div>

        {/* Prev/next arrows — cambian cuál misión queda activa */}
        {canCycle && (
          <>
            <button
              onClick={() => goTo(missionIndex - 1)}
              aria-label="Misión anterior"
              className="absolute left-2 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full"
              style={{ background: "rgba(10,11,12,0.55)" }}
            >
              <svg width="8" height="14" viewBox="0 0 8 14" fill="none">
                <path d="M7 1L1 7L7 13" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <button
              onClick={() => goTo(missionIndex + 1)}
              aria-label="Misión siguiente"
              className="absolute right-2 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full"
              style={{ background: "rgba(10,11,12,0.55)" }}
            >
              <svg width="8" height="14" viewBox="0 0 8 14" fill="none">
                <path d="M1 1L7 7L1 13" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </>
        )}

        {/* Carousel dots — uno por misión, clic para elegirla */}
        {missions.length > 0 && (
          <span className="absolute bottom-4 left-1/2 flex -translate-x-1/2 gap-1.5">
            {missions.map((m, i) => (
              <button
                key={m.id}
                onClick={() => onSelectMission(i)}
                aria-label={`Elegir ${m.title}`}
                className="h-2 w-2 rounded-full"
                style={{ background: i === missionIndex ? "var(--white)" : "var(--neutral-04)" }}
              />
            ))}
          </span>
        )}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------
// End game — mirror of the real /end-game screen
// ----------------------------------------------------------------------

function EndGameScreen({
  result,
  onRestart,
  onHome,
}: {
  result: QuizResult;
  onRestart: () => void;
  onHome: () => void;
}) {
  const precision = result.answered > 0 ? Math.round((result.correct / result.answered) * 100) : 0;
  const mm = String(Math.floor(result.elapsedSeconds / 60)).padStart(2, "0");
  const ss = String(result.elapsedSeconds % 60).padStart(2, "0");
  return (
    <div className="flex h-full flex-col px-5 py-8">
      <h3 className="text-center" style={{ fontSize: 24 }}>Misión Completada</h3>
      <div className="mt-2 flex justify-center gap-2">
        <span className="rounded-full px-3 py-1 text-xs" style={{ background: "var(--neutral-02)", color: "var(--text-secondary)" }}>
          Puntaje <span className="mono-num" style={{ color: "var(--white)" }}>{result.correct}/{result.total}</span>
        </span>
        <span className="rounded-full px-3 py-1 text-xs" style={{ background: "var(--neutral-02)", color: "var(--text-secondary)" }}>
          Precisión <span className="mono-num" style={{ color: "var(--white)" }}>{precision}%</span>
        </span>
      </div>

      <div className="mt-6 flex flex-1 flex-col gap-3">
        <StatRow value={`${result.correct}`} label="Resp. correctas" />
        <StatRow value={`${precision}%`} label="Precisión" />
        <StatRow value={`${mm}:${ss}`} label="Tiempo jugado" />
        <StatRow value={`${result.correct}`} label="Puntos (1 por acierto)" />
      </div>

      <div className="flex flex-col gap-2">
        <button
          onClick={onRestart}
          className="w-full rounded-xl px-4 py-3 text-sm font-medium"
          style={{ background: "var(--n09-a12)", color: "var(--white)" }}
        >
          Reiniciar
        </button>
        <button
          onClick={onHome}
          className="w-full rounded-xl px-4 py-3 text-sm font-medium"
          style={{ background: "var(--g-brand)", color: "var(--neutral-00)" }}
        >
          Volver al inicio
        </button>
      </div>
    </div>
  );
}

function StatRow({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl px-4 py-3" style={{ background: "var(--neutral-02)" }}>
      <span className="mono-num text-lg font-semibold" style={{ color: "var(--g-brand)" }}>{value}</span>
      <span className="text-sm" style={{ color: "var(--text-secondary)" }}>{label}</span>
    </div>
  );
}

// ----------------------------------------------------------------------
// Premios — demo mirror of the real /prizes catalogs
// ----------------------------------------------------------------------

const DEMO_CATALOGS: { tier: string; borderVar: string; prizes: { name: string; pieces: string }[] }[] = [
  {
    tier: "Catálogo Bronce",
    borderVar: "var(--alert)",
    prizes: [
      { name: "Bono Nequi de $10.000", pieces: "3/4" },
      { name: "GaliPizza", pieces: "0/4" },
      { name: "GaliCafé", pieces: "2/4" },
    ],
  },
  {
    tier: "Catálogo Plata",
    borderVar: "var(--text-tertiary)",
    prizes: [
      { name: "Streaming", pieces: "2/4" },
      { name: "GaliJuegos", pieces: "1/4" },
      { name: "Amazon", pieces: "3/4" },
    ],
  },
  {
    tier: "Catálogo Oro",
    borderVar: "var(--warning)",
    prizes: [
      { name: "GaliComida", pieces: "0/4" },
      { name: "GaliPelícula", pieces: "2/4" },
      { name: "GaliPinta", pieces: "2/4" },
    ],
  },
];

function RewardsScreen({ clientDisplayName }: { clientDisplayName: string }) {
  return (
    <div className="px-4 pb-4 pt-4">
      <p className="kicker">Premios · {clientDisplayName}</p>
      {DEMO_CATALOGS.map((cat) => (
        <div key={cat.tier} className="mt-4">
          <div className="flex items-center justify-between">
            <h4 style={{ fontSize: 16 }}>{cat.tier}</h4>
            <span
              className="rounded-full px-2 py-0.5 text-[10px]"
              style={{ background: "var(--success-a12)", color: "var(--success)" }}
            >
              Desbloqueado
            </span>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {cat.prizes.map((p) => (
              <div
                key={p.name}
                className="flex flex-col justify-between rounded-2xl p-3"
                style={{ background: "var(--neutral-02)", border: `1px solid ${cat.borderVar}` }}
              >
                <p className="text-xs font-medium leading-tight" style={{ color: "var(--white)" }}>{p.name}</p>
                <p className="mt-3 text-[10px] mono-num" style={{ color: "var(--text-muted)" }}>
                  GaliPiezas {p.pieces}
                </p>
              </div>
            ))}
          </div>
        </div>
      ))}
      <p className="mt-4 text-[10px]" style={{ color: "var(--text-muted)" }}>
        Contenido demo — los catálogos reales se configuran por cliente.
      </p>
    </div>
  );
}

// ----------------------------------------------------------------------
// Lotería — demo mirror of the real /lottery-detail
// ----------------------------------------------------------------------

function TicketsScreen() {
  return (
    <div className="flex h-full flex-col px-5 py-4">
      <p className="kicker">GaliTickets</p>
      <div className="mt-3 rounded-2xl p-5" style={{ background: "var(--neutral-02)" }}>
        <p className="mono-num text-2xl font-bold" style={{ color: "var(--g-brand)" }}>$500.000 COP</p>
        <p className="mt-1 text-xs" style={{ color: "var(--text-secondary)" }}>Juega el 30 de este mes</p>
        <p className="mt-3 text-sm leading-relaxed" style={{ color: "var(--text-secondary)" }}>
          El ganador es aleatorio. Cada GaliTicket es una oportunidad de ganar. La lotería se rifa cada mes.
        </p>
      </div>
      <div className="mt-4">
        <p className="text-sm font-medium" style={{ color: "var(--white)" }}>Requisitos</p>
        <ul className="mt-2 flex flex-col gap-2">
          {[
            "Debes estar en Nivel Oro",
            "15+ partidas este mes (no necesitas racha)",
            "30+ puntos en una partida",
            "0 procesos disciplinarios en curso",
          ].map((r) => (
            <li key={r} className="flex gap-2 text-sm" style={{ color: "var(--text-secondary)" }}>
              <span style={{ color: "var(--g-brand)" }}>·</span>
              {r}
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-6 text-[10px]" style={{ color: "var(--text-muted)" }}>
        Contenido demo — refleja los requisitos reales de la lotería GaliTicket.
      </p>
    </div>
  );
}
