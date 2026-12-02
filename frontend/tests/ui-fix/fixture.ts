import type { Case, Data } from "../../src/portfolio/model";
import type { Resume, ResumeData } from "../../src/resume/model";

const stamp = "2026-09-11T12:00:00Z";
const resume: ResumeData = {
  first_name: "Ирина",
  last_name: "Серова",
  position: "Сервис-менеджер",
  specialization: "Управление ИТ-сервисами",
  city: "Казань",
  about: "Помогаю командам сокращать сроки решения обращений.",
  level: "",
  skills: ["ITSM", "Анализ процессов"],
  salary: 170000,
  currency: "RUB",
  salary_period: "месяц",
  tax: "net",
  employment: ["full"],
  formats: ["remote"],
  relocation: null,
  no_experience: true,
  experience: [],
  education: [],
  languages: [],
  links: [],
  certificates: [],
  extra: "",
};
const work: Data = {
  author: "Ирина Серова",
  title: "Поддержка без повторов",
  direction: "Сервисные процессы",
  summary: "Анализ повторных обращений в службу поддержки.",
  role: "Руководитель проекта",
  skills: ["ITSM"],
  period: "2025",
  work_state: "finished",
  cover: null,
  blocks: [
    {
      id: "50dc9561-dce2-436c-a1d4-8ef4ed3409ae",
      kind: "text",
      text: "Переписала регламент передачи задач между линиями поддержки.",
    },
  ],
};
const ids = {
  resume: "3b27e337-536e-4e49-8683-190b8f555411",
  case: "e3802ded-75e1-4d15-b519-883a9ea39008",
};
export const targets = {
  resume: "/work/profile/resumes/" + ids.resume + "/edit",
  case: "/portfolio/" + ids.case + "/edit",
};
const initial = {
  resume: {
    id: ids.resume,
    status: "draft",
    creation_step: 1,
    revision: 1,
    created_at: stamp,
    updated_at: stamp,
    published_at: null,
    has_photo: false,
    experience_months: 0,
    position: resume.position,
    data: resume,
  } satisfies Resume,
  case: {
    id: ids.case,
    status: "draft",
    creation_step: 1,
    revision: 1,
    updated_at: stamp,
    published_at: null,
    own: true,
    assets: [],
    resumes: [],
    data: work,
  } satisfies Case,
  capacity: {
    min_slots: 1,
    max_slots: 50,
    used: 4,
    slots: 8,
    pending: 3,
    active: 1,
    overdue: 1,
    paused: false,
  },
  links: { items: [], version: 1 },
};
const key = "vnyatno.ui-fix.playground.v1";
function restore(): typeof initial {
  try {
    return JSON.parse(sessionStorage.getItem(key) || "null") ?? structuredClone(initial);
  } catch {
    return structuredClone(initial);
  }
}
let data = restore();
function persist() {
  try {
    sessionStorage.setItem(key, JSON.stringify(data));
  } catch {
    /* File viewers can disable storage. */
  }
}
export function reset() {
  data = structuredClone(initial);
  persist();
}
export function editExample(kind: "resume" | "case") {
  data[kind].creation_step = 0;
  persist();
}
export function installFixture() {
  window.fetch = async (input, init = {}) => {
    const url = new URL(String(input), "https://preview.invalid"),
      p = url.pathname,
      m = init.method ?? "GET";
    const reply = (value: unknown, status = 200) => Response.json(value, { status });
    const body = () => JSON.parse(String(init.body || "{}"));
    if (p.includes("/capacity/")) {
      if (m === "PUT") {
        Object.assign(data.capacity, body());
        persist();
      }
      return reply({ team: null, capacity: data.capacity });
    }
    if (p.endsWith("/rooms")) {
      const rows = ["Арина Орлова", "Команда клиентского сервиса", "Студия процессов"].map(
        (peer, i) => ({
          id: String(i),
          peer,
          title: [
            "Руководитель направления клиентской поддержки",
            "Аналитик сервисных процессов",
            "Аудит очереди обращений",
          ][i],
          incoming: i !== 1,
          formal: false,
          state: i === 2 ? "active" : "pending",
          due: i === 0 ? "2020-01-01" : "2099-01-01",
          updated: stamp,
          last_message: "Обсудим профессиональное предложение",
          unread: i === 0 ? 1 : 0,
        }),
      );
      const q = url.searchParams;
      return reply({
        more: false,
        items: rows.filter(
          (r) =>
            (q.get("bucket") === "all" ||
              r.state === (q.get("bucket") === "requests" ? "pending" : q.get("bucket"))) &&
            (q.get("direction") === "all" || r.incoming === (q.get("direction") === "in")) &&
            (r.peer + r.title).toLowerCase().includes((q.get("q") || "").toLowerCase()),
        ),
      });
    }
    if (p.endsWith("/portfolio")) {
      if (m === "PUT") {
        data.links = body();
        persist();
      }
      return reply(data.links);
    }
    if (p.endsWith("/portfolio/cases")) return reply({ items: [], total: 0, page: 1, size: 20 });
    const kind = p.includes(ids.resume) ? "resume" : p.includes(ids.case) ? "case" : null;
    if (!kind)
      return reply(
        { error: { message: "В этом примере доступны редакторы, нагрузка и фильтры." } },
        404,
      );
    const row = data[kind];
    if (m === "GET") return reply(row);
    if (Number(url.searchParams.get("version")) !== row.revision)
      return reply({ error: { message: "Запись изменилась." } }, 409);
    if (m === "PUT" && !p.endsWith("/photo")) {
      row.data = body();
      if (url.searchParams.has("step")) row.creation_step = Number(url.searchParams.get("step"));
    } else if (p.endsWith("/actions/publish")) {
      Object.assign(row, { status: "published", creation_step: 0 });
    } else
      return reply(
        { error: { message: "Загрузка файлов и управление статусами доступны в приложении." } },
        400,
      );
    row.revision++;
    persist();
    return reply(row);
  };
}
