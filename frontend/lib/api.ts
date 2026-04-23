const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface DishResult {
  dish_name: string;
  category: string;
  subcategory: string;
  img_file_id: string;
  description: string;
  score: number;
}

export interface ChatResponse {
  reply: string;
  dishes: DishResult[];
}

export async function sendChatMessage(
  clientId: string,
  message: string,
  history: ChatMessage[]
): Promise<ChatResponse> {
  const res = await fetch(`${API_BASE}/chat/${clientId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, history }),
  });

  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    throw new Error(error?.detail ?? `Error ${res.status}`);
  }

  return res.json();
}
