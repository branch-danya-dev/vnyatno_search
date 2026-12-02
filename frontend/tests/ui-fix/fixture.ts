import type { Msg } from "../../src/communication/model";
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
const threads = ["Арина Орлова", "Команда клиентского сервиса", "Студия процессов"].map(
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
const examples = {
  roomStates: {} as Record<string, string>,
  roomMuted: {} as Record<string, boolean>,
  messages: {} as Record<string, Msg[]>,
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
  links: { items: [] as { id: string; title: string; status: string }[], version: 1 },
};
const initial = {
  ...examples,
  finishedResume: {
    ...structuredClone(examples.resume),
    id: "da363913-2871-49f8-81e6-a66746358c24",
    creation_step: 0,
  },
  finishedCase: {
    ...structuredClone(examples.case),
    id: "1a174f66-6721-4954-a171-50c4930c23eb",
    creation_step: 0,
  },
};
export const existing = {
  resume: "/work/profile/resumes/" + initial.finishedResume.id + "/edit",
  case: "/portfolio/" + initial.finishedCase.id + "/edit",
};
const key = "vnyatno.ui-fix.playground.v3";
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
      const rows = threads.map((r) => ({ ...r, state: data.roomStates[r.id] ?? r.state }));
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
    const thread = /\/rooms\/(\d+)(?:\/(messages|read|actions))?$/.exec(p);
    if (thread) {
      const [, id, endpoint] = thread,
        r = threads.find((x) => x.id === id);
      if (!r) return reply({ error: { message: "Обращение недоступно." } }, 404);
      const messages = data.messages[id] ?? [
        { id: 1, body: r.last_message, kind: "message", mine: !r.incoming, created: stamp },
      ];
      if (endpoint === "read") return reply({});
      if (endpoint === "messages") {
        if (m === "POST") {
          messages.push({
            id: messages.length + 1,
            body: body().text,
            kind: "message",
            mine: true,
            created: new Date().toISOString(),
          });
          data.messages[id] = messages;
          persist();
        }
        return reply({
          more: false,
          items: messages.filter((x) => x.id > Number(url.searchParams.get("after") || 0)),
        });
      }
      if (endpoint === "actions") {
        const { action, muted } = body(),
          state: Record<string, string> = {
            accept: "active",
            close: "closed",
            withdraw: "withdrawn",
            decline: "declined",
            block: "blocked",
          };
        if (action === "mute") data.roomMuted[id] = muted;
        else if (state[action]) data.roomStates[id] = state[action];
        else
          return reply(
            { error: { message: "Это действие проверяется в приложении с подключённым API." } },
            422,
          );
        persist();
        return reply({});
      }
      return reply({
        id,
        mode: "work",
        state: data.roomStates[id] ?? r.state,
        incoming: r.incoming,
        due: r.due,
        extended: false,
        overdue: new Date(r.due) < new Date(),
        context: { kind: "offer", title: r.title, summary: "Сервисная команда", path: null },
        peer: { name: r.peer, team: null },
        interaction: null,
        agreements: [],
        last_read: 1,
        muted: data.roomMuted[id] ?? false,
      });
    }
    if (p.endsWith("/portfolio")) {
      if (m === "PUT") {
        const payload = body();
        if (payload.version !== data.links.version)
          return reply({ error: { message: "Подборка изменилась." } }, 409);
        data.links = {
          version: data.links.version + 1,
          items: payload.ids.map((id: string) => ({
            id,
            title: data.finishedCase.data.title,
            status: "draft",
          })),
        };
        persist();
      }
      return reply(data.links);
    }
    if (p.endsWith("/portfolio/cases"))
      return reply({
        items: [{ ...data.finishedCase, card: { title: data.finishedCase.data.title } }],
        total: 1,
        page: 1,
        size: 20,
      });
    const kind = (["resume", "case", "finishedResume", "finishedCase"] as const).find((k) =>
      p.includes(data[k].id),
    );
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
