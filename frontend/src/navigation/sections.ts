import type { IconName } from "../ui/Icon";

export type Mode = "work" | "hire";
export interface Section {
  slug: string;
  title: string;
  icon: IconName;
  empty: string;
  description: string;
}

export const modes = { work: "Ищу работу", hire: "Ищу специалистов" } as const;
export const hireMy: Section = {
  slug: "my",
  title: "Моё",
  icon: "bookmark",
  empty: "Пока ничего не сохранено",
  description: "Здесь будут специалисты, к которым вы захотите вернуться.",
};

export const hireTeam: Section = {
  slug: "team",
  title: "Команда",
  icon: "team",
  empty: "Пока нет команд",
  description: "Здесь будут ваши организации, стартапы и проекты.",
};

export const hireOffers: Section = {
  slug: "hiring",
  title: "Найм",
  icon: "case",
  empty: "Пока нет предложений о работе",
  description: "Здесь будут предложения, которые вы разместите для специалистов.",
};

export const sections: Record<Mode, readonly Section[]> = {
  work: [
    {
      slug: "feed",
      title: "Лента",
      icon: "grid",
      empty: "Пока нет предложений",
      description: "Здесь появятся предложения о работе и участии в проектах.",
    },
    {
      slug: "portfolio",
      title: "Портфолио",
      icon: "case",
      empty: "Кейсов пока нет",
      description: "Здесь появятся работы и проекты участников.",
    },
    {
      slug: "my",
      title: "Моё",
      icon: "bookmark",
      empty: "Пока ничего не сохранено",
      description: "Здесь будут предложения, к которым вы захотите вернуться.",
    },
    {
      slug: "profile",
      title: "Профиль",
      icon: "user",
      empty: "Профиль ещё не заполнен",
      description: "Здесь будет ваша профессиональная информация.",
    },
  ],
  hire: [
    {
      slug: "specialists",
      title: "Специалисты",
      icon: "search",
      empty: "Пока нет специалистов",
      description: "Здесь появятся специалисты, открытые к предложениям.",
    },
    hireOffers,
    hireMy,
    hireTeam,
  ],
};

export function pathFor(mode: Mode, section: Section) {
  return `/${mode}/${section.slug}`;
}
