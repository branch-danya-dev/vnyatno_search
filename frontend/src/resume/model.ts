export type Status = "draft" | "published" | "archived";
export type Action = "publish" | "unpublish" | "archive" | "restore" | "duplicate";
export const statuses: Record<Status, string> = {
  draft: "Черновик",
  published: "Опубликовано",
  archived: "В архиве",
};
export const employment = {
  full: "Полная занятость",
  part: "Частичная занятость",
  project: "Проектная работа",
  internship: "Стажировка",
  temporary: "Временная работа",
};
export const formats = {
  office: "Офис",
  remote: "Удалённо",
  hybrid: "Гибрид",
  field: "Разъездная работа",
};
export interface Job {
  company: string;
  role: string;
  start: string | null;
  end: string | null;
  current: boolean;
  duties: string;
  results: string;
}
export interface Study {
  school: string;
  subject: string;
  level: string;
  year: number | null;
  unfinished: boolean;
}
export interface Language {
  name: string;
  level: string;
}
export const periods = ["час", "смена", "день", "неделя", "месяц", "год"] as const;
export interface ResumeData {
  first_name: string;
  last_name: string;
  city: string;
  about: string;
  position: string;
  specialization: string;
  level: string;
  skills: string[];
  salary: number | null;
  salary_period?: (typeof periods)[number] | null;
  currency: string;
  tax: "gross" | "net";
  employment: (keyof typeof employment)[];
  formats: (keyof typeof formats)[];
  relocation: boolean | null;
  no_experience: boolean;
  experience: Job[];
  education: Study[];
  languages: Language[];
  certificates: string[];
  links: string[];
  extra: string;
}
export interface Summary {
  id: string;
  status: Status;
  position: string;
  revision: number;
  has_photo: boolean;
  created_at: string;
  updated_at: string;
  published_at: string | null;
}
export interface Resume extends Summary {
  creation_step?: number;
  data: ResumeData;
  experience_months: number;
}
export const newJob = (): Job => ({
  company: "",
  role: "",
  start: null,
  end: null,
  current: false,
  duties: "",
  results: "",
});
export const newStudy = (): Study => ({
  school: "",
  subject: "",
  level: "",
  year: null,
  unfinished: false,
});
export function prepare(data: ResumeData): ResumeData {
  const lines = (items: string[]) => items.map((s) => s.trim()).filter(Boolean);
  return {
    ...data,
    skills: lines(data.skills),
    links: lines(data.links),
    certificates: lines(data.certificates),
  };
}

export const actionNames = {
  publish: "Опубликовать",
  unpublish: "Снять с публикации",
  archive: "В архив",
  restore: "Восстановить",
  duplicate: "Дублировать",
};
export const statusActions: Record<Status, Action[]> = {
  draft: ["publish", "archive"],
  published: ["unpublish", "archive"],
  archived: ["restore"],
};
