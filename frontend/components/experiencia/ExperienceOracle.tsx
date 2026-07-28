"use client";

/**
 * GaliOráculo inside the experience shell — the nav item that replaces
 * "Troop". Pure re-housing of the existing, working chat (grounded RAG with
 * citations and dish cards); no logic changes.
 */

import { ChatWindow } from "@/components/ChatWindow";

export function ExperienceOracle({
  clientId,
  clientDisplayName,
}: {
  clientId: string;
  clientDisplayName: string;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="px-4 pb-1 pt-2">
        <p className="kicker">GaliOráculo</p>
      </div>
      <div className="min-h-0 flex-1">
        <ChatWindow clientId={clientId} clientDisplayName={clientDisplayName} />
      </div>
    </div>
  );
}
