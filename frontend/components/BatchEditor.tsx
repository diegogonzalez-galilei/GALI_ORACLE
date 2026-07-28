"use client";

/**
 * Mission editor for a question batch — mirrors the structure of Star Forge
 * (star-forge.galileilearning.com, the real Gali Admin) so what you edit here
 * maps 1:1 to what gets imported there later: a mission header (internal
 * name), a questions table, and an "Edit question" modal with text (/64),
 * 4 options (/32) with a single correct checkbox, and an optional image.
 *
 * The platform JSON contract stays frozen: the editor serializes ONLY
 * {id, text, priority, difficulty, questionType?, options[{text,isValid}]}.
 * Images live in the sibling image_matches list (positional 1-based join).
 * The JSON tab keeps the raw textarea used today to copy/paste into Galilei.
 */

import { useEffect, useMemo, useState } from "react";
import {
  listDishes,
  updateBatch,
  type DishCatalogItem,
  type ImageMatch,
  type PlatformQuestion,
  type QuestionBatch,
} from "@/lib/api";
import { imageUrl } from "./experiencia/ExperienceQuiz";

const MAX_QUESTION_CHARS = 64; // límite real de Star Forge
const MAX_OPTION_CHARS = 32;

const STATUS_LABEL: Record<string, { label: string; color: string; bg: string }> = {
  draft: { label: "Borrador", color: "var(--warning)", bg: "var(--warning-a12)" },
  reviewed: { label: "Revisado", color: "var(--success)", bg: "var(--success-a12)" },
  exported: { label: "Exportado", color: "var(--text-tertiary)", bg: "var(--n09-a08)" },
};

function parseQuestions(output: string): PlatformQuestion[] | null {
  try {
    const parsed = JSON.parse(output);
    return Array.isArray(parsed) ? (parsed as PlatformQuestion[]) : null;
  } catch {
    return null;
  }
}

function serializeQuestions(questions: PlatformQuestion[]): string {
  const clean = questions.map((q, i) => ({
    id: i + 1,
    text: q.text,
    priority: q.priority,
    difficulty: q.difficulty,
    ...(q.questionType ? { questionType: q.questionType } : {}),
    options: q.options.map((o) => ({ text: o.text, isValid: o.isValid })),
  }));
  return JSON.stringify(clean, null, 2);
}

function matchesToPositional(questions: PlatformQuestion[], matches: ImageMatch[]): (ImageMatch | null)[] {
  const byId = new Map(matches.map((m) => [m.question_id, m]));
  return questions.map((_, i) => byId.get(i + 1) ?? null);
}

function positionalToMatches(positional: (ImageMatch | null)[]): ImageMatch[] {
  const out: ImageMatch[] = [];
  positional.forEach((m, i) => {
    if (m) out.push({ ...m, question_id: i + 1 });
  });
  return out;
}

function questionText(q: PlatformQuestion): string {
  return q.text?.es || q.text?.en || "";
}

export function BatchEditor({
  clientId,
  batch,
  onUpdated,
}: {
  clientId: string;
  batch: QuestionBatch;
  onUpdated: (b: QuestionBatch) => void;
}) {
  const initialQuestions = useMemo(() => parseQuestions(batch.output), [batch.output]);

  const [tab, setTab] = useState<"mission" | "json">("mission");
  const [title, setTitle] = useState(batch.config.title ?? "");
  const [questions, setQuestions] = useState<PlatformQuestion[]>(initialQuestions ?? []);
  const [matchesByPos, setMatchesByPos] = useState<(ImageMatch | null)[]>(
    initialQuestions ? matchesToPositional(initialQuestions, batch.image_matches || []) : []
  );
  const [jsonText, setJsonText] = useState(batch.output);
  const [jsonError, setJsonError] = useState<string | null>(initialQuestions ? null : "JSON inválido");
  const [dirty, setDirty] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const status = STATUS_LABEL[batch.status] ?? STATUS_LABEL.draft;
  const languages: ("es" | "en")[] =
    batch.config.language === "bilingual" ? ["es", "en"] : batch.config.language === "en" ? ["en"] : ["es"];

  const markDirty = () => setDirty(true);

  const switchTab = (next: "mission" | "json") => {
    if (next === tab) return;
    if (next === "json") {
      // El editor es la fuente: reflejar su estado en el textarea
      if (!jsonError) setJsonText(serializeQuestions(questions));
      setTab("json");
      return;
    }
    // json → mission: reparse manual edits
    const parsed = parseQuestions(jsonText);
    if (!parsed) {
      setJsonError("JSON inválido — corrígelo en la tab JSON antes de usar el editor.");
    } else {
      setJsonError(null);
      setQuestions(parsed);
      setMatchesByPos((prev) => parsed.map((_, i) => prev[i] ?? null));
    }
    setTab("mission");
  };

  const currentOutput = () => (jsonError ? jsonText : serializeQuestions(questions));

  const persist = async (extra: { status?: string } = {}) => {
    setError(null);
    const update: Parameters<typeof updateBatch>[2] = {
      output: currentOutput(),
      image_matches: positionalToMatches(matchesByPos),
      config: { title: title.trim() },
      ...extra,
    };
    const updated = await updateBatch(clientId, batch.id, update);
    setJsonText(updated.output);
    setDirty(false);
    onUpdated(updated);
  };

  const handleSave = async () => {
    setBusy("save");
    try {
      await persist();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al guardar");
    } finally {
      setBusy(null);
    }
  };

  const handleReview = async () => {
    setBusy("review");
    try {
      await persist({ status: "reviewed" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al guardar");
    } finally {
      setBusy(null);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentOutput());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      const updated = await updateBatch(clientId, batch.id, { status: "exported" });
      onUpdated(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al copiar");
    }
  };

  const updateQuestion = (index: number, q: PlatformQuestion) => {
    setQuestions((prev) => prev.map((old, i) => (i === index ? q : old)));
    markDirty();
  };

  const deleteQuestion = (index: number) => {
    setQuestions((prev) => prev.filter((_, i) => i !== index));
    // Re-mapeo posicional: la foto de la pregunta eliminada se descarta,
    // las posteriores suben una posición.
    setMatchesByPos((prev) => prev.filter((_, i) => i !== index));
    setEditingIndex(null);
    markDirty();
  };

  const setMatch = (index: number, match: ImageMatch | null) => {
    setMatchesByPos((prev) => prev.map((old, i) => (i === index ? match : old)));
    markDirty();
  };

  return (
    <section className="flex flex-1 flex-col overflow-hidden">
      {/* Header: tabs + actions */}
      <div
        className="flex items-center justify-between gap-3 px-5 py-3 flex-shrink-0"
        style={{ borderBottom: "1px solid var(--border)" }}
      >
        <div className="flex items-center gap-1.5">
          {(["mission", "json"] as const).map((t) => (
            <button
              key={t}
              onClick={() => switchTab(t)}
              className="rounded-lg px-3 py-1.5 text-xs font-medium"
              style={
                tab === t
                  ? { background: "var(--neutral-03)", color: "var(--white)" }
                  : { background: "transparent", color: "var(--text-tertiary)" }
              }
            >
              {t === "mission" ? "Misión" : "JSON"}
            </button>
          ))}
          <span className="ml-2 text-xs mono-num" style={{ color: "var(--text-muted)" }}>
            {questions.length} preguntas
          </span>
          <span className="rounded-full px-2 py-0.5 text-xs" style={{ color: status.color, background: status.bg }}>
            {status.label}
          </span>
          {dirty && (
            <span className="text-xs" style={{ color: "var(--warning)" }}>
              Cambios sin guardar
            </span>
          )}
        </div>
        <div className="flex gap-2">
          {dirty && (
            <button
              onClick={handleSave}
              disabled={busy !== null}
              className="rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50"
              style={{ background: "var(--g-brand)", color: "var(--neutral-00)" }}
            >
              {busy === "save" ? "Guardando…" : "Guardar cambios"}
            </button>
          )}
          <button
            onClick={handleReview}
            disabled={busy !== null}
            className="rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50"
            style={{ background: "var(--n09-a08)", color: "var(--text-primary)" }}
          >
            {busy === "review" ? "Guardando…" : "Marcar revisado"}
          </button>
          <button
            onClick={handleCopy}
            className="rounded-lg px-3 py-1.5 text-xs font-medium"
            style={{ background: "var(--n09-a12)", color: "var(--white)" }}
          >
            {copied ? "Copiado" : "Copiar JSON"}
          </button>
        </div>
      </div>

      {error && (
        <div className="mx-5 mt-3 rounded-xl px-4 py-2.5 text-xs" style={{ background: "var(--error-a12)", color: "var(--error)" }}>
          {error}
        </div>
      )}

      {tab === "json" ? (
        <div className="flex-1 overflow-hidden p-4">
          <textarea
            value={jsonText}
            onChange={(e) => {
              setJsonText(e.target.value);
              markDirty();
            }}
            spellCheck={false}
            className="h-full w-full resize-none rounded-xl p-4 text-xs leading-relaxed outline-none mono-num"
            style={{ background: "var(--neutral-02)", color: "var(--text-secondary)", border: "1px solid var(--border)" }}
          />
        </div>
      ) : jsonError ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <p className="text-sm" style={{ color: "var(--error)" }}>
            {jsonError}
          </p>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Mission header — estilo "Edit content" de Star Forge */}
          <div className="rounded-2xl p-4 space-y-2" style={{ background: "var(--neutral-02)" }}>
            <label className="block text-xs" style={{ color: "var(--text-secondary)" }}>
              Nombre interno de la misión
            </label>
            <input
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                markDirty();
              }}
              placeholder={`Misión · ${new Date(batch.created_at).toLocaleDateString("es-CO", { day: "2-digit", month: "short" })}`}
              className="w-full rounded-lg px-3 py-2 text-sm outline-none"
              style={{ background: "var(--neutral-03)", color: "var(--text-primary)", border: "1px solid var(--border)" }}
            />
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              Etiqueta de catálogo — los jugadores nunca la ven. Así se llamará al importarla en Galilei.
            </p>
          </div>

          {/* Questions table — estilo Star Forge */}
          <div className="overflow-hidden rounded-2xl" style={{ border: "1px solid var(--border)" }}>
            <table className="w-full text-left" style={{ borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ background: "var(--neutral-02)" }}>
                  <th className="px-3 py-2.5 text-xs font-medium" style={{ color: "var(--text-tertiary)", width: 36 }}>#</th>
                  <th className="px-3 py-2.5 text-xs font-medium" style={{ color: "var(--text-tertiary)" }}>Pregunta</th>
                  <th className="px-3 py-2.5 text-xs font-medium" style={{ color: "var(--text-tertiary)", width: 80 }}>Opciones</th>
                  <th className="px-3 py-2.5 text-xs font-medium" style={{ color: "var(--text-tertiary)", width: 90 }}>Dificultad</th>
                  <th className="px-3 py-2.5 text-xs font-medium" style={{ color: "var(--text-tertiary)", width: 90 }}>Imagen</th>
                </tr>
              </thead>
              <tbody>
                {questions.map((q, i) => {
                  const match = matchesByPos[i];
                  return (
                    <tr
                      key={i}
                      onClick={() => setEditingIndex(i)}
                      className="cursor-pointer"
                      style={{ borderTop: "1px solid var(--border)" }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = "var(--n09-a08)")}
                      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                    >
                      <td className="px-3 py-2.5 text-xs mono-num" style={{ color: "var(--text-muted)" }}>{i + 1}</td>
                      <td className="px-3 py-2.5 text-sm" style={{ color: "var(--text-primary)" }}>
                        {questionText(q) || <span style={{ color: "var(--text-muted)" }}>Sin texto</span>}
                        {q.questionType === "photo" && (
                          <span className="ml-2 rounded-full px-2 py-0.5 text-[10px]" style={{ background: "var(--n09-a08)", color: "var(--text-tertiary)" }}>
                            Foto
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs mono-num" style={{ color: "var(--text-secondary)" }}>
                        {q.options?.length ?? 0}
                      </td>
                      <td className="px-3 py-2.5 text-xs mono-num" style={{ color: "var(--text-secondary)" }}>
                        {q.difficulty}
                      </td>
                      <td className="px-3 py-2.5">
                        {match ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={imageUrl(match.img_file_id)}
                            alt={match.dish_name}
                            title={match.dish_name}
                            className="h-8 w-12 rounded-md object-cover"
                          />
                        ) : (
                          <span className="text-xs" style={{ color: "var(--text-muted)" }}>—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {questions.length === 0 && (
                  <tr style={{ borderTop: "1px solid var(--border)" }}>
                    <td colSpan={5} className="px-3 py-6 text-center text-sm" style={{ color: "var(--text-muted)" }}>
                      Este batch no tiene preguntas.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {editingIndex !== null && questions[editingIndex] && (
        <QuestionModal
          key={editingIndex}
          clientId={clientId}
          index={editingIndex}
          question={questions[editingIndex]}
          match={matchesByPos[editingIndex]}
          languages={languages}
          onSave={(q, m) => {
            updateQuestion(editingIndex, q);
            setMatch(editingIndex, m);
            setEditingIndex(null);
          }}
          onDelete={() => deleteQuestion(editingIndex)}
          onClose={() => setEditingIndex(null)}
        />
      )}
    </section>
  );
}

// ----------------------------------------------------------------------
// Edit question modal — réplica del "Edit question" de Star Forge
// ----------------------------------------------------------------------

function QuestionModal({
  clientId,
  index,
  question,
  match,
  languages,
  onSave,
  onDelete,
  onClose,
}: {
  clientId: string;
  index: number;
  question: PlatformQuestion;
  match: ImageMatch | null;
  languages: ("es" | "en")[];
  onSave: (q: PlatformQuestion, m: ImageMatch | null) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<PlatformQuestion>(() => JSON.parse(JSON.stringify(question)));
  const [draftMatch, setDraftMatch] = useState<ImageMatch | null>(match);
  const [lang, setLang] = useState<"es" | "en">(languages[0]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showPicker, setShowPicker] = useState(false);

  const setText = (value: string) =>
    setDraft((d) => ({ ...d, text: { ...d.text, [lang]: value } }));

  const setOptionText = (j: number, value: string) =>
    setDraft((d) => ({
      ...d,
      options: d.options.map((o, k) => (k === j ? { ...o, text: { ...o.text, [lang]: value } } : o)),
    }));

  const setCorrect = (j: number) =>
    setDraft((d) => ({
      ...d,
      options: d.options.map((o, k) => ({ ...o, isValid: k === j })),
    }));

  const setNumber = (field: "priority" | "difficulty", value: number) =>
    setDraft((d) => ({ ...d, [field]: value }));

  const text = draft.text?.[lang] ?? "";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
      style={{ background: "rgba(10, 11, 12, 0.6)" }}
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl"
        style={{ background: "var(--neutral-02)", border: "1px solid var(--border)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: "1px solid var(--border)" }}>
          <h4 style={{ fontSize: 16 }}>Editar pregunta {index + 1}</h4>
          {languages.length > 1 && (
            <div className="flex gap-1">
              {languages.map((l) => (
                <button
                  key={l}
                  onClick={() => setLang(l)}
                  className="rounded-lg px-2.5 py-1 text-xs font-medium"
                  style={
                    lang === l
                      ? { background: "var(--neutral-03)", color: "var(--white)" }
                      : { background: "transparent", color: "var(--text-tertiary)" }
                  }
                >
                  {l === "es" ? "Español" : "Inglés"}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Pregunta */}
          <div>
            <label className="block text-xs mb-1.5" style={{ color: "var(--text-secondary)" }}>
              Pregunta ({lang === "es" ? "Español" : "Inglés"})
            </label>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={MAX_QUESTION_CHARS}
              rows={2}
              className="w-full resize-none rounded-xl px-3 py-2.5 text-sm outline-none"
              style={{ background: "var(--neutral-03)", color: "var(--text-primary)", border: "1px solid var(--border)" }}
            />
            <p className="mt-1 text-xs mono-num" style={{ color: "var(--text-muted)" }}>
              {text.length}/{MAX_QUESTION_CHARS}
            </p>
          </div>

          {/* Opciones */}
          <div className="space-y-2.5">
            <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
              Opciones ({draft.options.length})
            </p>
            {draft.options.map((opt, j) => {
              const otext = opt.text?.[lang] ?? "";
              return (
                <div
                  key={j}
                  className="rounded-xl p-3"
                  style={{
                    background: "var(--neutral-03)",
                    border: opt.isValid ? "1px solid var(--success)" : "1px solid var(--border)",
                  }}
                >
                  <div className="flex items-center gap-3">
                    <input
                      value={otext}
                      onChange={(e) => setOptionText(j, e.target.value)}
                      maxLength={MAX_OPTION_CHARS}
                      className="flex-1 rounded-lg px-3 py-2 text-sm outline-none"
                      style={{ background: "var(--neutral-02)", color: "var(--text-primary)", border: "1px solid var(--border)" }}
                    />
                    <label className="flex flex-shrink-0 cursor-pointer items-center gap-1.5 text-xs" style={{ color: opt.isValid ? "var(--success)" : "var(--text-tertiary)" }}>
                      <input
                        type="checkbox"
                        checked={opt.isValid}
                        onChange={() => setCorrect(j)}
                        className="accent-[#22C55E]"
                      />
                      Correcta
                    </label>
                  </div>
                  <p className="mt-1 text-xs mono-num" style={{ color: "var(--text-muted)" }}>
                    {otext.length}/{MAX_OPTION_CHARS}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Priority / Difficulty */}
          <div className="grid grid-cols-2 gap-3">
            {(["priority", "difficulty"] as const).map((field) => (
              <div key={field}>
                <label className="block text-xs mb-1.5" style={{ color: "var(--text-secondary)" }}>
                  {field === "priority" ? "Prioridad" : "Dificultad"}
                </label>
                <select
                  value={draft[field]}
                  onChange={(e) => setNumber(field, parseInt(e.target.value))}
                  className="w-full rounded-lg px-3 py-2 text-sm outline-none"
                  style={{ background: "var(--neutral-03)", color: "var(--text-primary)", border: "1px solid var(--border)" }}
                >
                  {[1, 2, 3].map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          {/* Imagen */}
          <div>
            <label className="block text-xs mb-1.5" style={{ color: "var(--text-secondary)" }}>
              Imagen (opcional)
            </label>
            {draftMatch ? (
              <div className="flex items-center gap-3 rounded-xl p-3" style={{ background: "var(--neutral-03)", border: "1px solid var(--border)" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imageUrl(draftMatch.img_file_id)}
                  alt={draftMatch.dish_name}
                  className="h-16 w-24 flex-shrink-0 rounded-lg object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm" style={{ color: "var(--text-primary)" }}>{draftMatch.dish_name}</p>
                  <p className="text-xs mono-num" style={{ color: "var(--text-muted)" }}>
                    {draftMatch.match_score >= 1 ? "Asignada manualmente" : `Match automático · ${draftMatch.match_score.toFixed(2)}`}
                  </p>
                </div>
                <button
                  onClick={() => setShowPicker(true)}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium flex-shrink-0"
                  style={{ background: "var(--n09-a12)", color: "var(--white)" }}
                >
                  Cambiar
                </button>
                <button
                  onClick={() => setDraftMatch(null)}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium flex-shrink-0"
                  style={{ background: "var(--n09-a08)", color: "var(--text-tertiary)" }}
                >
                  Quitar
                </button>
              </div>
            ) : (
              <button
                onClick={() => setShowPicker(true)}
                className="w-full rounded-xl px-4 py-4 text-sm"
                style={{ background: "var(--neutral-03)", color: "var(--text-tertiary)", border: "1px dashed var(--neutral-04)" }}
              >
                Seleccionar imagen del catálogo
              </button>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-5 py-4" style={{ borderTop: "1px solid var(--border)" }}>
          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <span className="text-xs" style={{ color: "var(--error)" }}>¿Eliminar esta pregunta?</span>
              <button
                onClick={onDelete}
                className="rounded-lg px-3 py-1.5 text-xs font-medium"
                style={{ background: "var(--error)", color: "var(--white)" }}
              >
                Eliminar
              </button>
              <button
                onClick={() => setConfirmDelete(false)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium"
                style={{ color: "var(--text-tertiary)" }}
              >
                No
              </button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmDelete(true)}
              className="rounded-lg px-3 py-1.5 text-xs font-medium"
              style={{ color: "var(--error)" }}
            >
              Eliminar pregunta
            </button>
          )}
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="rounded-xl px-4 py-2 text-sm font-medium"
              style={{ color: "var(--text-tertiary)" }}
            >
              Cancelar
            </button>
            <button
              onClick={() => onSave(draft, draftMatch)}
              className="rounded-xl px-5 py-2 text-sm font-medium"
              style={{ background: "var(--g-brand)", color: "var(--neutral-00)" }}
            >
              Guardar
            </button>
          </div>
        </div>

        {showPicker && (
          <DishPicker
            clientId={clientId}
            onPick={(d) => {
              setDraftMatch({
                question_id: index + 1,
                img_file_id: d.img_file_id,
                dish_name: d.dish_name,
                dish_slug: d.dish_slug,
                match_score: 1.0, // asignación humana
              });
              setShowPicker(false);
            }}
            onClose={() => setShowPicker(false)}
          />
        )}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------
// Dish picker — catálogo de fotos del cliente
// ----------------------------------------------------------------------

function DishPicker({
  clientId,
  onPick,
  onClose,
}: {
  clientId: string;
  onPick: (d: DishCatalogItem) => void;
  onClose: () => void;
}) {
  const [dishes, setDishes] = useState<DishCatalogItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let cancelled = false;
    listDishes(clientId)
      .then((d) => {
        if (!cancelled) setDishes(d);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Error al cargar el catálogo");
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  const filtered = (dishes ?? []).filter(
    (d) =>
      d.dish_name.toLowerCase().includes(search.toLowerCase()) ||
      d.category.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div
      className="absolute inset-0 z-10 flex flex-col"
      style={{ background: "var(--neutral-02)" }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-3 px-5 py-4" style={{ borderBottom: "1px solid var(--border)" }}>
        <h4 className="flex-shrink-0" style={{ fontSize: 15 }}>Elegir imagen</h4>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar plato…"
          autoFocus
          className="flex-1 rounded-lg px-3 py-2 text-sm outline-none"
          style={{ background: "var(--neutral-03)", color: "var(--text-primary)", border: "1px solid var(--border)" }}
        />
        <button onClick={onClose} className="text-sm flex-shrink-0" style={{ color: "var(--text-tertiary)" }}>
          Cerrar
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        {error ? (
          <p className="text-sm" style={{ color: "var(--error)" }}>{error}</p>
        ) : dishes === null ? (
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>Cargando catálogo…</p>
        ) : filtered.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--text-muted)" }}>Sin platos que coincidan.</p>
        ) : (
          <div className="grid grid-cols-3 gap-3">
            {filtered.map((d) => (
              <button
                key={d.img_file_id + d.dish_name}
                onClick={() => onPick(d)}
                className="overflow-hidden rounded-xl text-left"
                style={{ background: "var(--neutral-03)", border: "1px solid var(--border)" }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imageUrl(d.img_file_id)} alt={d.dish_name} className="h-24 w-full object-cover" loading="lazy" />
                <div className="p-2">
                  <p className="truncate text-xs font-medium" style={{ color: "var(--text-primary)" }}>{d.dish_name}</p>
                  {d.category && (
                    <p className="truncate text-[10px]" style={{ color: "var(--text-muted)" }}>{d.category}</p>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
