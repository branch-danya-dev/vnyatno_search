export const ownPath = "/api/v1/me/portfolio/cases";
export const publicPath = "/api/v1/portfolio/cases";
export const kinds = {
  text: "Текст",
  image: "Изображение",
  gallery: "Галерея",
  video: "Видео",
  link: "Ссылка",
  metric: "Показатель",
  stage: "Этап",
} as const;
export type Kind = keyof typeof kinds;
export type State = "ongoing" | "finished";
export const states = { ongoing: "В процессе", finished: "Завершено" };
export const statuses = { draft: "Черновик", published: "Опубликовано", archived: "В архиве" };
export interface Block {
  purpose?: "result" | null;
  kind: Kind;
  id: string;
  title?: string;
  text?: string;
  period?: string;
  note?: string;
  value?: string;
  unit?: string;
  url?: string;
  caption?: string;
  asset?: string | null;
  assets?: string[];
  blocks?: Block[];
}
export type Asset = { id: string; mime: string; size: number; in_use: boolean };
export interface Data {
  title: string;
  author: string;
  summary: string;
  direction: string;
  skills: string[];
  role: string;
  period: string;
  work_state: State;
  cover: string | null;
  blocks: Block[];
}
export interface Case {
  creation_step?: number;
  id: string;
  status: keyof typeof statuses;
  revision: number;
  data: Data;
  assets: Asset[];
  resumes: { id: string; title: string }[];
  published_at: string | null;
  updated_at: string;
  own: boolean;
}
export interface Entry
  extends Pick<Case, "id" | "status" | "revision" | "published_at" | "updated_at" | "own"> {
  card: Pick<
    Data,
    "title" | "author" | "summary" | "direction" | "skills" | "work_state" | "cover"
  > & { stages: number; metric: Block | null; visual: boolean };
}
export interface Page {
  items: Entry[];
  total: number;
  page: number;
  size: number;
}
export const actions: Record<Case["status"], string[]> = {
  draft: ["publish", "archive"],
  published: ["unpublish", "archive"],
  archived: ["restore"],
};
export const labels: Record<string, string> = {
  publish: "Опубликовать",
  unpublish: "Снять с публикации",
  archive: "В архив",
  restore: "Восстановить",
};
export const date = (v: string) => new Date(v).toLocaleDateString("ru-RU");
export function move<T>(items: T[], index: number, delta: number) {
  const copy = [...items];
  const [item] = copy.splice(index, 1);
  copy.splice(index + delta, 0, item);
  return copy;
}
export function fresh(kind: Kind): Block {
  const base = { id: crypto.randomUUID(), kind };
  if (kind === "stage") return { ...base, title: "", period: "", text: "", blocks: [] };
  if (kind === "text") return { ...base, text: "" };
  if (kind === "metric") return { ...base, title: "", value: "", unit: "", note: "" };
  if (kind === "gallery") return { ...base, assets: [], caption: "" };
  if (kind === "link") return { ...base, url: "", caption: "" };
  if (kind === "video") return { ...base, url: "", asset: null, caption: "" };
  return { ...base, asset: null, caption: "" };
}
