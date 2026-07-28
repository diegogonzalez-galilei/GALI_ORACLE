"use client";

import { useState } from "react";
import type { ChatMessage, Citation, DishResult } from "@/lib/api";
import { DishCard } from "./DishCard";

interface MessageBubbleProps {
  message: ChatMessage;
  dishes?: DishResult[];
  citations?: Citation[];
}

function applyBold(text: string) {
  return text.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}

/** Render a line of text turning [S1] markers into tappable citation chips. */
function LineWithCitations({
  text,
  citations,
  onOpen,
}: {
  text: string;
  citations: Citation[];
  onOpen: (c: Citation) => void;
}) {
  const parts = text.split(/(\[S\d+\])/g);
  return (
    <p>
      {parts.map((part, i) => {
        const m = part.match(/^\[(S\d+)\]$/);
        if (m) {
          const citation = citations.find((c) => c.marker === m[1]);
          if (citation) {
            return (
              <button
                key={i}
                onClick={() => onOpen(citation)}
                className="mx-0.5 inline-flex items-center rounded-full px-1.5 align-middle text-[10px] font-medium leading-4"
                style={{
                  background: "var(--n09-a12)",
                  color: "var(--text-secondary)",
                  transform: "translateY(-1px)",
                }}
                title={citation.source_title}
              >
                {m[1]}
              </button>
            );
          }
          return null;
        }
        return <span key={i} dangerouslySetInnerHTML={{ __html: applyBold(part) }} />;
      })}
    </p>
  );
}

function parseContent(
  text: string,
  citations: Citation[],
  onOpen: (c: Citation) => void
) {
  const lines = text.split("\n");
  const elements: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (key: string) => {
    if (listItems.length > 0) {
      elements.push(
        <ul key={key} className="flex flex-col gap-1 pl-1">
          {listItems.map((item, i) => (
            <li key={i} className="flex gap-2">
              <span style={{ color: "var(--g-brand)" }}>·</span>
              <span className="flex-1">
                <LineWithCitations text={item} citations={citations} onOpen={onOpen} />
              </span>
            </li>
          ))}
        </ul>
      );
      listItems = [];
    }
  };

  lines.forEach((line, i) => {
    const isBullet = /^\s*[\*\-]\s+/.test(line);
    if (isBullet) {
      listItems.push(line.replace(/^\s*[\*\-]\s+/, ""));
    } else {
      flushList(`list-${i}`);
      if (!line.trim()) {
        if (elements.length > 0) elements.push(<div key={`br-${i}`} className="h-1" />);
      } else {
        elements.push(
          <LineWithCitations key={i} text={line} citations={citations} onOpen={onOpen} />
        );
      }
    }
  });
  flushList("list-end");

  return elements;
}

export function MessageBubble({ message, dishes, citations = [] }: MessageBubbleProps) {
  const isUser = message.role === "user";
  const [openCitation, setOpenCitation] = useState<Citation | null>(null);

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div className={`flex flex-col gap-2 ${isUser ? "items-end max-w-[82%]" : "items-start w-full"}`}>
        <div
          className="rounded-2xl px-4 py-3 text-sm leading-relaxed"
          style={
            isUser
              ? {
                  background: "var(--g-brand)",
                  color: "var(--neutral-00)",
                  fontWeight: 500,
                  borderBottomRightRadius: "4px",
                }
              : {
                  background: "var(--neutral-01)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border)",
                  borderBottomLeftRadius: "4px",
                  width: "100%",
                }
          }
        >
          {isUser ? (
            message.content
          ) : (
            <div className="flex flex-col gap-1">
              {parseContent(message.content, citations, setOpenCitation)}
            </div>
          )}
        </div>

        {/* Citation sources row */}
        {!isUser && citations.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {citations.map((c) => (
              <button
                key={c.marker}
                onClick={() => setOpenCitation(c)}
                className="rounded-full px-2.5 py-1 text-xs"
                style={{
                  background: "var(--neutral-02)",
                  color: "var(--text-tertiary)",
                  border: "1px solid var(--border)",
                }}
              >
                {c.marker} · {c.source_title}
                {c.page ? ` · pág. ${c.page}` : ""}
              </button>
            ))}
          </div>
        )}

        {!isUser && dishes && dishes.length > 0 && (
          <div className="w-full overflow-x-auto no-scrollbar pb-1">
            <div className="flex gap-3" style={{ width: "max-content" }}>
              {dishes.map((dish) => (
                <DishCard key={dish.dish_name} dish={dish} />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Passage viewer */}
      {openCitation && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
          style={{ background: "rgba(10, 11, 12, 0.6)" }}
          onClick={() => setOpenCitation(null)}
        >
          <div
            className="w-full max-w-lg rounded-t-2xl p-5 sm:rounded-2xl"
            style={{ background: "var(--neutral-02)", border: "1px solid var(--border)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="kicker">Fuente citada · {openCitation.marker}</p>
                <h4 style={{ fontSize: 16 }}>
                  {openCitation.source_title}
                  {openCitation.page ? ` · página ${openCitation.page}` : ""}
                </h4>
              </div>
              <button
                onClick={() => setOpenCitation(null)}
                className="rounded-lg px-2 py-1 text-sm"
                style={{ color: "var(--text-muted)" }}
                aria-label="Cerrar"
              >
                Cerrar
              </button>
            </div>
            <div
              className="mt-3 max-h-72 overflow-y-auto rounded-xl p-4 text-sm leading-relaxed whitespace-pre-wrap"
              style={{
                background: "var(--neutral-03)",
                color: "var(--text-secondary)",
              }}
            >
              {openCitation.passage}
            </div>
            <p className="mt-3 text-xs" style={{ color: "var(--text-muted)" }}>
              Este es el pasaje exacto de la fuente en que se basó la respuesta.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
