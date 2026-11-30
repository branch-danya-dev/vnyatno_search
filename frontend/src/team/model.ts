export const kinds = {
  organization: "Организация",
  startup: "Стартап",
  project: "Независимый проект",
} as const;
export const stages = {
  startup: {
    idea: "Идея",
    prototype: "Прототип",
    mvp: "MVP",
    live: "Действующий продукт",
    scaling: "Масштабирование",
  },
  project: {
    concept: "Концепция",
    forming: "Формирование команды",
    development: "Разработка",
    testing: "Тестирование",
    launched: "Запущен",
  },
} as const;
export type Kind = keyof typeof kinds;
export const statuses = {
  draft: "Черновик",
  published: "Опубликована",
  archived: "В архиве",
} as const;
export type Status = keyof typeof statuses;
export type Action = "publish" | "unpublish" | "archive" | "restore";
interface Common {
  name: string;
  activity: string;
  brief: string;
  description: string;
  location: string;
  size: string;
  website: string;
  links: string[];
}
export type TeamData = Common &
  (
    | { kind: "organization"; legal_name: string; founded_year: number | null; industry: string }
    | { kind: "startup"; goal: string; stage: keyof typeof stages.startup | null; product: string }
    | {
        kind: "project";
        goal: string;
        stage: keyof typeof stages.project | null;
        project_description: string;
      }
  );
export interface PageData {
  data: TeamData;
  has_logo: boolean;
}
export interface Team extends PageData {
  id: string;
  status: Status;
  revision: number;
  created_at: string;
  updated_at: string;
  published_at: string | null;
}
export interface TeamSummary {
  id: string;
  kind: Kind;
  name: string;
  brief: string;
  status: Status;
  revision: number;
  has_logo: boolean;
}
export interface Workspace {
  teams: TeamSummary[];
  active_id: string | null;
}
export function stageName(data: TeamData) {
  if (data.kind === "startup" && data.stage) return stages.startup[data.stage];
  if (data.kind === "project" && data.stage) return stages.project[data.stage];
  return "";
}
