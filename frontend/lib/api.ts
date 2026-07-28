const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    throw new Error(error?.detail ?? `Error ${res.status}`);
  }
  return res.json();
}

// --- Chat ---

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
  price: string;
  score: number;
}

export interface Citation {
  marker: string;
  source_id: string;
  source_title: string;
  passage: string;
  page?: number | null;
  kind: "doc" | "dish";
}

export interface ChatResponse {
  reply: string;
  dishes: DishResult[];
  citations: Citation[];
}

export async function sendChatMessage(
  clientId: string,
  message: string,
  history: ChatMessage[]
): Promise<ChatResponse> {
  return request(`/chat/${clientId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, history }),
  });
}

// --- Clients ---

export interface ClientRow {
  id: string;
  name: string;
  created_at: string;
  source_count: number;
}

export async function listClients(): Promise<ClientRow[]> {
  return request("/sources/clients");
}

// --- Sources ---

export interface Source {
  id: string;
  notebook_id: string;
  client_id: string;
  source_type: string;
  origin: string;
  title: string;
  status: string;
  raw_uri?: string;
  metadata: Record<string, unknown>;
  version: number;
  indexed_at?: string;
  created_at: string;
  text_length?: number;
}

export async function listSources(clientId: string): Promise<Source[]> {
  return request(`/sources/${clientId}`);
}

export async function uploadSource(clientId: string, file: File): Promise<Source> {
  const form = new FormData();
  form.append("file", file);
  return request(`/sources/${clientId}/upload`, { method: "POST", body: form });
}

export async function pasteSource(clientId: string, title: string, text: string): Promise<Source> {
  return request(`/sources/${clientId}/paste`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, text }),
  });
}

export async function importMenu(clientId: string): Promise<Source> {
  return request(`/sources/${clientId}/import-menu`, { method: "POST" });
}

export async function archiveSource(clientId: string, sourceId: string): Promise<void> {
  await request(`/sources/${clientId}/${sourceId}`, { method: "DELETE" });
}

// --- Topics ---

export interface Topic {
  id: string;
  title: string;
  weight: number;
  subtopics: Topic[];
}

export async function generateTopics(clientId: string, sourceId: string): Promise<Topic[]> {
  return request(`/topics/${clientId}/${sourceId}/generate`, { method: "POST" });
}

export async function getTopics(clientId: string, sourceId: string): Promise<Topic[]> {
  return request(`/topics/${clientId}/${sourceId}`);
}

// --- Question batches ---

export interface ImageMatch {
  question_id: number;
  img_file_id: string;
  dish_name: string;
  dish_slug: string;
  match_score: number;
}

export interface QuestionBatch {
  id: string;
  client_id: string;
  source_ids: string[];
  topic_titles: string[];
  config: {
    quantity: number;
    language: string;
    generated?: number;
    instructions?: string;
    title?: string;
  };
  output: string;
  image_matches: ImageMatch[];
  image_match_summary?: { matched: number; total: number };
  status: "draft" | "reviewed" | "exported";
  created_at: string;
  updated_at: string;
}

export interface PlatformQuestion {
  id?: number;
  text: { es?: string; en?: string };
  priority: number;
  difficulty: number;
  questionType?: string;
  options: { text: { es?: string; en?: string }; isValid: boolean }[];
}

export interface PhotoQuiz {
  questions: PlatformQuestion[];
  image_matches: ImageMatch[];
}

export async function matchBatchImages(clientId: string, batchId: string): Promise<QuestionBatch> {
  return request(`/questions/${clientId}/batches/${batchId}/match-images`, { method: "POST" });
}

export async function getPhotoQuiz(clientId: string, count: number): Promise<PhotoQuiz> {
  return request(`/questions/${clientId}/photo-quiz?count=${count}`);
}

export async function generateQuestions(
  clientId: string,
  sourceIds: string[],
  quantity: number,
  language: string,
  topicTitles: string[],
  instructions: string = ""
): Promise<QuestionBatch> {
  return request(`/questions/${clientId}/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source_ids: sourceIds,
      quantity,
      language,
      topic_titles: topicTitles,
      instructions,
    }),
  });
}

// --- Client guidelines (permanent generation guidance) ---

export async function getGuidelines(clientId: string): Promise<string> {
  const res = await request<{ guidelines: string }>(`/questions/${clientId}/guidelines`);
  return res.guidelines;
}

export async function saveGuidelines(clientId: string, guidelines: string): Promise<string> {
  const res = await request<{ guidelines: string }>(`/questions/${clientId}/guidelines`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ guidelines }),
  });
  return res.guidelines;
}

// --- Dish catalog (image picker for the mission editor) ---

export interface DishCatalogItem {
  dish_name: string;
  dish_slug: string;
  category: string;
  img_file_id: string;
}

export async function listDishes(clientId: string): Promise<DishCatalogItem[]> {
  const res = await request<{ dishes: DishCatalogItem[] }>(`/questions/${clientId}/dishes`);
  return res.dishes;
}

export async function listBatches(clientId: string): Promise<QuestionBatch[]> {
  return request(`/questions/${clientId}/batches`);
}

export async function updateBatch(
  clientId: string,
  batchId: string,
  update: {
    output?: string;
    status?: string;
    image_matches?: ImageMatch[];
    config?: Record<string, unknown>;
  }
): Promise<QuestionBatch> {
  return request(`/questions/${clientId}/batches/${batchId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(update),
  });
}

export async function deleteBatch(clientId: string, batchId: string): Promise<void> {
  await request(`/questions/${clientId}/batches/${batchId}`, { method: "DELETE" });
}
