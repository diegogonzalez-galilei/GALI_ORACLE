"use client";

import { useEffect, useRef, useState } from "react";
import { MessageBubble } from "./MessageBubble";
import { sendChatMessage, type ChatMessage, type Citation, type DishResult } from "@/lib/api";

interface ExtendedMessage extends ChatMessage {
  dishes?: DishResult[];
  citations?: Citation[];
}

interface ChatWindowProps {
  clientId: string;
  clientDisplayName: string;
}

const SUGGESTED_QUERIES = [
  "¿Qué ingredientes lleva la Avoburger?",
  "¿Cómo se presenta este plato?",
  "¿Tiene alérgenos?",
  "¿Cuál es la porción estándar?",
];

export function ChatWindow({ clientId, clientDisplayName }: ChatWindowProps) {
  const [messages, setMessages] = useState<ExtendedMessage[]>([
    {
      role: "assistant",
      content: `¡Hola! Soy **GaliOráculo**.\n\nEstoy aquí para ayudarte con el menú y los manuales de **${clientDisplayName}**: ingredientes, preparaciones, protocolos y más. Cada respuesta trae su fuente. ¿Qué necesitas saber?`,
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(true);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function clearChat() {
    setMessages([{
      role: "assistant",
      content: `¡Hola! Soy **GaliOráculo**.\n\nEstoy aquí para ayudarte con el menú y los manuales de **${clientDisplayName}**: ingredientes, preparaciones, protocolos y más. Cada respuesta trae su fuente. ¿Qué necesitas saber?`,
    }]);
    setShowSuggestions(true);
    setInput("");
    setError(null);
  }

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  async function submit(text: string) {
    text = text.trim();
    if (!text || loading) return;

    setShowSuggestions(false);
    setMessages((prev) => [...prev, { role: "user", content: text }]);
    setInput("");
    setLoading(true);
    setError(null);

    const history: ChatMessage[] = messages.map(({ role, content }) => ({ role, content }));

    try {
      const response = await sendChatMessage(clientId, text, history);
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: response.reply, dishes: response.dishes, citations: response.citations },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error desconocido";
      setError(msg);
      setMessages((prev) => prev.slice(0, -1));
      setInput(text);
    } finally {
      setLoading(false);
      inputRef.current?.focus();
    }
  }

  return (
    <div className="flex h-full flex-col" style={{ background: "var(--gali-bg)" }}>
      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-3 py-4">
        <div className="flex flex-col gap-3">
          {messages.map((msg, i) => (
            <MessageBubble key={i} message={msg} dishes={msg.dishes} citations={msg.citations} />
          ))}

          {showSuggestions && messages.length === 1 && (
            <div className="overflow-x-auto no-scrollbar pt-1">
              <div className="flex gap-2" style={{ width: "max-content" }}>
                {SUGGESTED_QUERIES.map((q) => (
                  <button
                    key={q}
                    onClick={() => submit(q)}
                    className="flex-shrink-0 rounded-full px-4 py-2 text-xs font-semibold transition-opacity active:opacity-60"
                    style={{
                      background: "var(--gali-surface-2)",
                      color: "var(--gali-cyan)",
                      border: "1px solid var(--gali-border)",
                    }}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {loading && (
            <div className="flex justify-start">
              <div
                className="rounded-2xl rounded-bl-sm px-5 py-4"
                style={{ background: "var(--gali-surface)", border: "1px solid var(--gali-border)" }}
              >
                <span className="flex gap-1.5 items-center">
                  {["-0.3s", "-0.15s", "0s"].map((delay) => (
                    <span
                      key={delay}
                      className="h-2 w-2 rounded-full animate-bounce"
                      style={{
                        background: "var(--gali-cyan)",
                        animationDelay: delay,
                      }}
                    />
                  ))}
                </span>
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {error && (
        <div
          className="mx-3 mb-2 rounded-xl px-4 py-2.5 text-xs"
          style={{ background: "#2a1010", color: "#ff6b6b", border: "1px solid #4a1a1a" }}
        >
          {error}
        </div>
      )}

      {/* Input bar */}
      <div
        className="px-3 pt-2 pb-safe"
        style={{
          borderTop: "1px solid var(--gali-border)",
          background: "var(--gali-bg)",
          paddingBottom: "max(12px, env(safe-area-inset-bottom))",
        }}
      >
        <form
          onSubmit={(e) => { e.preventDefault(); submit(input); }}
          className="flex items-center gap-2"
        >
          <button
            type="button"
            onClick={clearChat}
            className="flex-shrink-0 flex h-11 w-11 items-center justify-center rounded-full transition-opacity active:opacity-70"
            style={{ background: "var(--gali-surface)", border: "1px solid var(--gali-border)" }}
            aria-label="Borrar chat"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--gali-text-muted)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6l-1 14H6L5 6" />
              <path d="M10 11v6M14 11v6" />
              <path d="M9 6V4h6v2" />
            </svg>
          </button>
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Pregunta sobre el menú o los manuales…"
            disabled={loading}
            className="flex-1 rounded-full px-4 py-3 text-sm outline-none transition disabled:opacity-40"
            style={{
              background: "var(--gali-surface)",
              color: "var(--gali-text)",
              border: "1px solid var(--gali-border)",
            }}
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="flex-shrink-0 flex h-11 w-11 items-center justify-center rounded-full transition-opacity active:opacity-70 disabled:opacity-30"
            style={{ background: "var(--gali-green)" }}
            aria-label="Enviar"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0d0d0d" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </button>
        </form>
      </div>
    </div>
  );
}
