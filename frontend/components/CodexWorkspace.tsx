"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  archiveSource,
  deleteBatch,
  generateQuestions,
  generateTopics,
  getGuidelines,
  getTopics,
  importMenu,
  listBatches,
  listSources,
  pasteSource,
  saveGuidelines,
  uploadSource,
  type QuestionBatch,
  type Source,
  type Topic,
} from "@/lib/api";
import { BatchEditor } from "./BatchEditor";

const SOURCE_TYPE_LABEL: Record<string, string> = {
  scraped_menu: "Menú scrapeado",
  uploaded_pdf: "PDF",
  uploaded_doc: "Documento",
  uploaded_sheet: "Hoja de cálculo",
  pasted_text: "Texto",
  voice_note: "Nota de voz",
};

const MAX_QUANTITY = 300;

const STATUS_LABEL: Record<string, { label: string; color: string; bg: string }> = {
  draft: { label: "Borrador", color: "var(--warning)", bg: "var(--warning-a12)" },
  reviewed: { label: "Revisado", color: "var(--success)", bg: "var(--success-a12)" },
  exported: { label: "Exportado", color: "var(--text-tertiary)", bg: "var(--n09-a08)" },
};

export function CodexWorkspace({
  clientId,
  clientDisplayName,
}: {
  clientId: string;
  clientDisplayName: string;
}) {
  const [sources, setSources] = useState<Source[]>([]);
  const [selectedSourceIds, setSelectedSourceIds] = useState<Set<string>>(new Set());
  const [topics, setTopics] = useState<Topic[]>([]);
  const [topicsSourceId, setTopicsSourceId] = useState<string | null>(null);
  const [selectedTopics, setSelectedTopics] = useState<Set<string>>(new Set());
  const [batches, setBatches] = useState<QuestionBatch[]>([]);
  const [activeBatch, setActiveBatch] = useState<QuestionBatch | null>(null);

  const [quantity, setQuantity] = useState(5);
  const [language, setLanguage] = useState<"es" | "en" | "bilingual">("es");
  const [instructions, setInstructions] = useState("");

  const [guidelines, setGuidelines] = useState("");
  const [guidelinesDirty, setGuidelinesDirty] = useState(false);
  const [showGuidelines, setShowGuidelines] = useState(false);

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPaste, setShowPaste] = useState(false);
  const [pasteTitle, setPasteTitle] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const elapsedTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (busy === "generate") {
      setElapsedSeconds(0);
      elapsedTimerRef.current = setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    } else if (elapsedTimerRef.current) {
      clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
    return () => {
      if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    };
  }, [busy]);

  const refresh = useCallback(async () => {
    try {
      const [s, b] = await Promise.all([listSources(clientId), listBatches(clientId)]);
      setSources(s);
      setBatches(b);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al cargar datos");
    }
  }, [clientId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    getGuidelines(clientId)
      .then((g) => {
        setGuidelines(g);
        setGuidelinesDirty(false);
        if (g) setShowGuidelines(true);
      })
      .catch(() => {});
  }, [clientId]);

  const withBusy = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Algo salió mal");
    } finally {
      setBusy(null);
    }
  };

  const handleUpload = (file: File) =>
    withBusy("upload", async () => {
      await uploadSource(clientId, file);
      await refresh();
    });

  const handlePaste = () =>
    withBusy("paste", async () => {
      await pasteSource(clientId, pasteTitle || "Texto pegado", pasteText);
      setShowPaste(false);
      setPasteTitle("");
      setPasteText("");
      await refresh();
    });

  const handleImportMenu = () =>
    withBusy("import", async () => {
      await importMenu(clientId);
      await refresh();
    });

  const handleArchive = (sourceId: string) =>
    withBusy(`archive-${sourceId}`, async () => {
      await archiveSource(clientId, sourceId);
      setSelectedSourceIds((prev) => {
        const next = new Set(prev);
        next.delete(sourceId);
        return next;
      });
      if (topicsSourceId === sourceId) {
        setTopics([]);
        setTopicsSourceId(null);
      }
      await refresh();
    });

  const toggleSource = (id: string) => {
    setSelectedSourceIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const loadTopics = (sourceId: string) =>
    withBusy("topics", async () => {
      setTopicsSourceId(sourceId);
      setSelectedTopics(new Set());
      const existing = await getTopics(clientId, sourceId);
      if (existing.length > 0) {
        setTopics(existing);
      } else {
        setTopics(await generateTopics(clientId, sourceId));
      }
      setSelectedSourceIds((prev) => new Set(prev).add(sourceId));
    });

  const regenTopics = () =>
    withBusy("topics", async () => {
      if (!topicsSourceId) return;
      setSelectedTopics(new Set());
      setTopics(await generateTopics(clientId, topicsSourceId));
    });

  const toggleTopic = (title: string) => {
    setSelectedTopics((prev) => {
      const next = new Set(prev);
      if (next.has(title)) next.delete(title);
      else next.add(title);
      return next;
    });
  };

  const handleGenerate = () => {
    if (busy) return; // guard against double-submit while a request is already in flight
    withBusy("generate", async () => {
      const batch = await generateQuestions(
        clientId,
        Array.from(selectedSourceIds),
        quantity,
        language,
        Array.from(selectedTopics),
        instructions.trim()
      );
      setActiveBatch(batch);
      await refresh();
    });
  };

  const handleSaveGuidelines = () =>
    withBusy("guidelines", async () => {
      const saved = await saveGuidelines(clientId, guidelines);
      setGuidelines(saved);
      setGuidelinesDirty(false);
    });

  const handleDeleteBatch = (batchId: string) =>
    withBusy(`delete-batch-${batchId}`, async () => {
      await deleteBatch(clientId, batchId);
      if (activeBatch?.id === batchId) setActiveBatch(null);
      await refresh();
    });

  return (
    <div className="flex flex-col" style={{ height: "100dvh", background: "var(--neutral-00)" }}>
      {/* Header */}
      <header
        className="flex items-center gap-4 px-5 py-3 flex-shrink-0"
        style={{ borderBottom: "1px solid var(--border)", background: "var(--neutral-01)" }}
      >
        <Link href="/" className="text-sm" style={{ color: "var(--text-muted)" }}>
          ← Clientes
        </Link>
        <div className="min-w-0 flex-1">
          <p className="kicker">Galilei Codex</p>
          <h4 className="truncate" style={{ fontSize: 16 }}>{clientDisplayName}</h4>
        </div>
        <Link
          href={`/codex/${clientId}/experiencia`}
          className="rounded-xl px-4 py-2 text-sm font-medium"
          style={{ background: "var(--g-brand)", color: "var(--neutral-00)" }}
        >
          Experiencia
        </Link>
        <Link
          href={`/oracle/${clientId}`}
          className="rounded-xl px-4 py-2 text-sm font-medium"
          style={{ background: "var(--n09-a08)", color: "var(--text-primary)" }}
        >
          Abrir GaliOráculo
        </Link>
      </header>

      {error && (
        <div
          className="mx-5 mt-3 rounded-xl px-4 py-3 text-sm"
          style={{ background: "var(--error-a12)", color: "var(--error)" }}
        >
          {error}
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        {/* Sources sidebar */}
        <aside
          className="flex w-80 flex-col flex-shrink-0 overflow-y-auto"
          style={{ background: "var(--neutral-01)", borderRight: "1px solid var(--border)" }}
        >
          <div className="p-4 space-y-3">
            <p className="kicker">Fuentes</p>

            <div className="flex flex-col gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.txt,.xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUpload(f);
                  e.target.value = "";
                }}
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={busy === "upload"}
                className="rounded-xl px-4 py-2.5 text-sm font-medium text-left disabled:opacity-50"
                style={{ background: "var(--neutral-02)", color: "var(--text-primary)" }}
              >
                {busy === "upload" ? "Subiendo…" : "Subir archivo (PDF, DOCX, TXT, XLSX, XLS, CSV)"}
              </button>
              <button
                onClick={() => setShowPaste(true)}
                className="rounded-xl px-4 py-2.5 text-sm font-medium text-left"
                style={{ background: "var(--neutral-02)", color: "var(--text-primary)" }}
              >
                Pegar texto
              </button>
              <button
                onClick={handleImportMenu}
                disabled={busy === "import"}
                className="rounded-xl px-4 py-2.5 text-sm font-medium text-left disabled:opacity-50"
                style={{ background: "var(--neutral-02)", color: "var(--text-primary)" }}
              >
                {busy === "import" ? "Importando…" : "Importar menú desde Drive"}
              </button>
            </div>

            <ul className="space-y-2 pt-2">
              {sources.length === 0 && (
                <li className="text-xs" style={{ color: "var(--text-muted)" }}>
                  Sin fuentes todavía. Sube un manual o importa el menú.
                </li>
              )}
              {sources.map((s) => {
                const selected = selectedSourceIds.has(s.id);
                return (
                  <li
                    key={s.id}
                    className="rounded-xl p-3 cursor-pointer"
                    style={{
                      background: selected ? "var(--g-a08)" : "var(--neutral-02)",
                      border: selected ? "1px solid var(--g-a20)" : "1px solid transparent",
                    }}
                    onClick={() => toggleSource(s.id)}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-2">
                        <span
                          className="mt-0.5 flex h-4 w-4 flex-shrink-0 items-center justify-center rounded"
                          style={{
                            border: selected ? "1px solid var(--g-brand)" : "1px solid var(--neutral-04)",
                            background: selected ? "var(--g-brand)" : "transparent",
                          }}
                          title={selected ? "Incluida al generar" : "Clic para incluir al generar"}
                        >
                          {selected && (
                            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                              <path d="M2 5.5L4 7.5L8 3" stroke="#0A0B0C" strokeWidth="1.5" strokeLinecap="round" />
                            </svg>
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate" style={{ color: "var(--white)" }}>
                            {s.title}
                          </p>
                          <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                            {SOURCE_TYPE_LABEL[s.source_type] ?? s.source_type}
                            {typeof s.text_length === "number" && s.text_length > 0 && (
                              <span className="mono-num"> · {Math.round(s.text_length / 1000)}k caracteres</span>
                            )}
                          </p>
                        </div>
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleArchive(s.id);
                        }}
                        className="text-xs flex-shrink-0"
                        style={{ color: "var(--text-muted)" }}
                        title="Archivar fuente"
                      >
                        ✕
                      </button>
                    </div>
                    <div className="mt-2 flex gap-2">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          loadTopics(s.id);
                        }}
                        disabled={busy === "topics"}
                        className="text-xs font-medium disabled:opacity-50"
                        style={{ color: topicsSourceId === s.id ? "var(--g-brand)" : "var(--text-tertiary)" }}
                      >
                        {busy === "topics" && topicsSourceId === s.id ? "Analizando…" : "Ver temas"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>

        {/* Main area */}
        <main className="flex flex-1 overflow-hidden">
          {/* Topics + config */}
          <section className="flex w-96 flex-col flex-shrink-0 overflow-y-auto p-5 gap-5" style={{ borderRight: "1px solid var(--border)" }}>
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="kicker">Mapa de temas</p>
                {topicsSourceId && (
                  <button
                    onClick={regenTopics}
                    disabled={busy === "topics"}
                    className="text-xs font-medium disabled:opacity-50"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    Regenerar
                  </button>
                )}
              </div>

              {topics.length === 0 ? (
                <p className="text-sm" style={{ color: "var(--text-muted)" }}>
                  Elige "Ver temas" en una fuente para generar su mapa de contenido.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {topics.map((t) => (
                    <TopicNode
                      key={t.id}
                      topic={t}
                      depth={0}
                      selected={selectedTopics}
                      onToggle={toggleTopic}
                    />
                  ))}
                </ul>
              )}
            </div>

            {/* Guía de contenido — permanente por cliente, se inyecta en cada generación */}
            <div className="space-y-3 rounded-2xl p-4" style={{ background: "var(--neutral-02)" }}>
              <button
                onClick={() => setShowGuidelines((v) => !v)}
                className="flex w-full items-center justify-between"
              >
                <p className="kicker">Guía de contenido</p>
                <span className="text-xs" style={{ color: "var(--text-muted)" }}>
                  {showGuidelines ? "Ocultar" : guidelines ? "Ver" : "Agregar"}
                </span>
              </button>
              {showGuidelines && (
                <>
                  <textarea
                    value={guidelines}
                    onChange={(e) => {
                      setGuidelines(e.target.value);
                      setGuidelinesDirty(true);
                    }}
                    rows={4}
                    maxLength={4000}
                    placeholder="Qué deben ser las preguntas de este cliente. Ej: enfócate en protocolos de servicio y venta sugerida; tono cercano; prioriza la carta nueva; evita preguntas de precios."
                    className="w-full resize-none rounded-xl px-3 py-2.5 text-sm outline-none"
                    style={{ background: "var(--neutral-03)", color: "var(--text-primary)", border: "1px solid var(--border)" }}
                  />
                  <div className="flex items-center justify-between">
                    <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                      Se aplica a todas las generaciones de {clientDisplayName}.
                    </p>
                    {guidelinesDirty && (
                      <button
                        onClick={handleSaveGuidelines}
                        disabled={busy === "guidelines"}
                        className="rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                        style={{ background: "var(--g-brand)", color: "var(--neutral-00)" }}
                      >
                        {busy === "guidelines" ? "Guardando…" : "Guardar guía"}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="space-y-3 rounded-2xl p-4" style={{ background: "var(--neutral-02)" }}>
              <p className="kicker">Configuración</p>

              <div>
                <label className="block text-xs mb-2" style={{ color: "var(--text-secondary)" }}>
                  Idioma de salida
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(["es", "en", "bilingual"] as const).map((lang) => (
                    <button
                      key={lang}
                      onClick={() => setLanguage(lang)}
                      className="rounded-lg px-2 py-2 text-xs font-medium"
                      style={
                        language === lang
                          ? { background: "var(--neutral-03)", color: "var(--white)" }
                          : { background: "transparent", color: "var(--text-tertiary)", border: "1px solid var(--border)" }
                      }
                    >
                      {lang === "es" ? "Español" : lang === "en" ? "Inglés" : "Bilingüe"}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs mb-2" style={{ color: "var(--text-secondary)" }}>
                  Cantidad de preguntas
                </label>
                <input
                  type="number"
                  min={1}
                  max={MAX_QUANTITY}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, Math.min(MAX_QUANTITY, parseInt(e.target.value) || 1)))}
                  className="w-full rounded-lg px-3 py-2 text-sm mono-num outline-none"
                  style={{ background: "var(--neutral-03)", color: "var(--text-primary)", border: "1px solid var(--border)" }}
                />
                {quantity > 25 && (
                  <p className="mt-1.5 text-xs" style={{ color: "var(--text-muted)" }}>
                    Se genera en tandas de 25 · puede tardar {Math.ceil(quantity / 25) * 20}-{Math.ceil(quantity / 25) * 40}s
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs mb-2" style={{ color: "var(--text-secondary)" }}>
                  Enfoque de esta tanda (opcional)
                </label>
                <input
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  maxLength={500}
                  placeholder="ej: solo postres y bebidas"
                  className="w-full rounded-lg px-3 py-2 text-sm outline-none"
                  style={{ background: "var(--neutral-03)", color: "var(--text-primary)", border: "1px solid var(--border)" }}
                />
              </div>

              <div className="text-xs space-y-1" style={{ color: "var(--text-muted)" }}>
                <p>
                  {selectedSourceIds.size} {selectedSourceIds.size === 1 ? "fuente seleccionada" : "fuentes seleccionadas"}
                  {selectedSourceIds.size === 0 && " · clic en una fuente para incluirla"}
                </p>
                <p>
                  {selectedTopics.size === 0
                    ? "Todos los temas"
                    : `${selectedTopics.size} ${selectedTopics.size === 1 ? "tema" : "temas"}`}
                </p>
                {selectedSourceIds.size > 1 && (
                  <p style={{ color: "var(--g-brand)" }}>Mezclando {selectedSourceIds.size} fuentes en una sola generación</p>
                )}
              </div>

              <button
                onClick={handleGenerate}
                disabled={busy !== null || selectedSourceIds.size === 0}
                className="flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-medium disabled:opacity-60"
                style={{ background: "var(--g-brand)", color: "var(--neutral-00)" }}
              >
                {busy === "generate" ? (
                  <>
                    <span
                      className="h-3.5 w-3.5 flex-shrink-0 animate-spin rounded-full"
                      style={{ border: "2px solid var(--neutral-00)", borderTopColor: "transparent" }}
                    />
                    Generando… {elapsedSeconds}s
                  </>
                ) : (
                  "Generar preguntas"
                )}
              </button>

              {busy === "generate" && (
                <p className="text-center text-xs" style={{ color: "var(--text-muted)" }}>
                  No cierres ni vuelvas a generar — esto puede tardar hasta un par de minutos con muchas preguntas.
                </p>
              )}
            </div>

            {/* Batch history */}
            <div className="space-y-2">
              <p className="kicker">Historial</p>
              {batches.length === 0 ? (
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                  Los batches generados aparecerán aquí.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {batches.map((b) => {
                    const st = STATUS_LABEL[b.status] ?? STATUS_LABEL.draft;
                    const deleting = busy === `delete-batch-${b.id}`;
                    return (
                      <li key={b.id} className="group relative">
                        <button
                          onClick={() => setActiveBatch(b)}
                          className="w-full rounded-xl px-3 py-2.5 pr-9 text-left"
                          style={{
                            background: activeBatch?.id === b.id ? "var(--neutral-03)" : "var(--neutral-02)",
                            opacity: deleting ? 0.5 : 1,
                          }}
                        >
                          {b.config.title && (
                            <p className="mb-0.5 truncate text-sm font-medium" style={{ color: "var(--white)" }}>
                              {b.config.title}
                            </p>
                          )}
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs mono-num" style={{ color: "var(--text-secondary)" }}>
                              {new Date(b.created_at).toLocaleString("es-CO", {
                                day: "2-digit",
                                month: "short",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                              {" · "}
                              {b.config.quantity} preguntas
                              {b.image_match_summary && b.image_match_summary.matched > 0 && (
                                <span style={{ color: "var(--text-muted)" }}>
                                  {" · "}{b.image_match_summary.matched}/{b.image_match_summary.total} con foto
                                </span>
                              )}
                            </span>
                            <span
                              className="rounded-full px-2 py-0.5 text-xs"
                              style={{ color: st.color, background: st.bg }}
                            >
                              {st.label}
                            </span>
                          </div>
                          {b.config.instructions && (
                            <p className="mt-1 truncate text-xs" style={{ color: "var(--g-brand)" }}>
                              Enfoque: {b.config.instructions}
                            </p>
                          )}
                          {b.topic_titles.length > 0 && (
                            <p className="mt-1 text-xs truncate" style={{ color: "var(--text-muted)" }}>
                              {b.topic_titles.join(" · ")}
                            </p>
                          )}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteBatch(b.id);
                          }}
                          disabled={deleting}
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 opacity-50 transition-opacity hover:opacity-100 disabled:opacity-60"
                          style={{ color: "var(--text-muted)" }}
                          title="Eliminar batch"
                          aria-label="Eliminar batch"
                        >
                          {deleting ? (
                            <span
                              className="block h-3.5 w-3.5 animate-spin rounded-full"
                              style={{ border: "2px solid var(--text-muted)", borderTopColor: "transparent" }}
                            />
                          ) : (
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                              <path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14" />
                            </svg>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          {/* Output — editor de misión estilo Star Forge + tab JSON */}
          <div className="relative flex flex-1 flex-col overflow-hidden">
            {activeBatch ? (
              <BatchEditor
                key={activeBatch.id}
                clientId={clientId}
                batch={activeBatch}
                onUpdated={(b) => {
                  setActiveBatch(b);
                  refresh();
                }}
              />
            ) : (
              <div className="flex flex-1 items-center justify-center">
                <p className="text-sm" style={{ color: "var(--text-muted)" }}>
                  Genera un batch o elige uno del historial para verlo aquí.
                </p>
              </div>
            )}

            {busy === "generate" && (
              <div
                className="absolute inset-4 z-20 flex flex-col items-center justify-center gap-3 rounded-xl"
                style={{ background: "rgba(10, 11, 12, 0.85)", backdropFilter: "blur(2px)" }}
              >
                <span
                  className="h-8 w-8 animate-spin rounded-full"
                  style={{ border: "3px solid var(--g-brand)", borderTopColor: "transparent" }}
                />
                <p className="text-sm font-medium" style={{ color: "var(--white)" }}>
                  Generando preguntas… {elapsedSeconds}s
                </p>
                <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                  No vuelvas a hacer clic en "Generar preguntas"
                </p>
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Paste modal */}
      {showPaste && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-6"
          style={{ background: "rgba(10, 11, 12, 0.6)" }}
          onClick={() => setShowPaste(false)}
        >
          <div
            className="w-full max-w-xl rounded-2xl p-5 space-y-4"
            style={{ background: "var(--neutral-02)", border: "1px solid var(--border)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <h4>Pegar texto fuente</h4>
            <input
              value={pasteTitle}
              onChange={(e) => setPasteTitle(e.target.value)}
              placeholder="Título de la fuente"
              className="w-full rounded-xl px-4 py-2.5 text-sm outline-none"
              style={{ background: "var(--neutral-03)", color: "var(--text-primary)", border: "1px solid var(--border)" }}
            />
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Pega aquí el manual, guion o texto operativo…"
              rows={10}
              className="w-full resize-none rounded-xl px-4 py-3 text-sm outline-none"
              style={{ background: "var(--neutral-03)", color: "var(--text-primary)", border: "1px solid var(--border)" }}
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowPaste(false)}
                className="rounded-xl px-4 py-2.5 text-sm font-medium"
                style={{ color: "var(--text-tertiary)" }}
              >
                Cancelar
              </button>
              <button
                onClick={handlePaste}
                disabled={!pasteText.trim() || busy === "paste"}
                className="rounded-xl px-5 py-2.5 text-sm font-medium disabled:opacity-40"
                style={{ background: "var(--g-brand)", color: "var(--neutral-00)" }}
              >
                {busy === "paste" ? "Guardando…" : "Agregar fuente"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TopicNode({
  topic,
  depth,
  selected,
  onToggle,
}: {
  topic: Topic;
  depth: number;
  selected: Set<string>;
  onToggle: (title: string) => void;
}) {
  const isSelected = selected.has(topic.title);
  return (
    <li>
      <button
        onClick={() => onToggle(topic.title)}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left"
        style={{
          marginLeft: depth * 14,
          width: `calc(100% - ${depth * 14}px)`,
          background: isSelected ? "var(--g-a08)" : "transparent",
        }}
      >
        <span
          className="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded"
          style={{
            border: isSelected ? "1px solid var(--g-brand)" : "1px solid var(--neutral-04)",
            background: isSelected ? "var(--g-brand)" : "transparent",
          }}
        >
          {isSelected && (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <path d="M2 5.5L4 7.5L8 3" stroke="#0A0B0C" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          )}
        </span>
        <span className="flex-1 text-sm truncate" style={{ color: isSelected ? "var(--white)" : "var(--text-secondary)" }}>
          {topic.title}
        </span>
        {depth === 0 && topic.weight > 0 && (
          <span className="text-xs mono-num flex-shrink-0" style={{ color: "var(--text-muted)" }}>
            {topic.weight}
          </span>
        )}
      </button>
      {topic.subtopics?.length > 0 && (
        <ul className="mt-1 space-y-1">
          {topic.subtopics.map((st) => (
            <TopicNode key={st.id} topic={st} depth={depth + 1} selected={selected} onToggle={onToggle} />
          ))}
        </ul>
      )}
    </li>
  );
}
