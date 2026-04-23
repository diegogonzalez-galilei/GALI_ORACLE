"use client";

import { useState } from "react";
import type { DishResult } from "@/lib/api";
import Image from "next/image";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

interface DishCardProps {
  dish: DishResult;
}

export function DishCard({ dish }: DishCardProps) {
  const [expanded, setExpanded] = useState(false);
  const imgSrc = dish.img_file_id ? `${API_BASE}/images/${dish.img_file_id}` : null;

  return (
    <div
      className="relative flex-shrink-0 w-44 rounded-2xl overflow-hidden cursor-pointer select-none"
      style={{ background: "var(--gali-surface)", border: "1px solid var(--gali-border)" }}
      onClick={() => setExpanded((v) => !v)}
    >
      {/* Image */}
      <div className="relative h-28 w-full" style={{ background: "var(--gali-surface-2)" }}>
        {imgSrc ? (
          <Image src={imgSrc} alt={dish.dish_name} fill className="object-cover" unoptimized />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-3xl">🍽️</div>
        )}
      </div>

      {/* Info */}
      <div className="p-2.5">
        <p
          className="text-xs font-bold text-white leading-tight"
          style={{
            display: "-webkit-box",
            WebkitLineClamp: expanded ? undefined : 2,
            WebkitBoxOrient: "vertical",
            overflow: expanded ? "visible" : "hidden",
          }}
        >
          {dish.dish_name}
        </p>
        <p className="mt-0.5 text-xs truncate" style={{ color: "var(--gali-text-muted)" }}>
          {dish.category}
        </p>

        {/* Description — shown on expand */}
        {expanded && dish.description && (
          <p
            className="mt-2 text-xs leading-relaxed"
            style={{ color: "var(--gali-text-muted)", borderTop: "1px solid var(--gali-border)", paddingTop: "8px" }}
          >
            {dish.description}
          </p>
        )}

        {/* Expand hint */}
        <div className="mt-1.5 flex justify-end">
          <span className="text-xs" style={{ color: "var(--gali-cyan)" }}>
            {expanded ? "▲ menos" : "▼ ver más"}
          </span>
        </div>
      </div>
    </div>
  );
}
