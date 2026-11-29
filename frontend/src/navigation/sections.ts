import type { LucideIcon } from "lucide-react";
import {
  Bookmark,
  BriefcaseBusiness,
  ContactRound,
  GalleryVerticalEnd,
  ListFilter,
  Search,
  UsersRound,
} from "lucide-react";

export type Mode = "work" | "hire";
export interface Section {
  slug: string;
  title: string;
  icon: LucideIcon;
  empty: string;
  description: string;
}

export const modes = { work: "Ищу работу", hire: "Ищу специалистов" } as const;
export const hireMy: Section = {
      slug: "my",
      title: "Моё",
      icon: Bookmark,
      empty: "Пока ничего не сохранено",
      description: "Здесь будут специалисты, к которым вы захотите вернуться.",
    };

export const sections: Record<Mode, readonly Section[]> = {
  work: [
    {
      slug: "feed",
      title: "Лента",
      icon: ListFilter,
      empty: "Пока нет предложений",
      description: "Здесь появятся предложения о работе и участии в проектах.",
    },
    {
      slug: "portfolio",
      title: "Портфолио",
      icon: GalleryVerticalEnd,
      empty: "Пока нет публикаций",
      description: "Здесь появятся работы и проекты участников.",
    },
    {
      slug: "my",
      title: "Моё",
      icon: Bookmark,
      empty: "Пока ничего не сохранено",
      description: "Здесь будут предложения, к которым вы захотите вернуться.",
    },
    {
      slug: "profile",
      title: "Профиль",
      icon: ContactRound,
      empty: "Профиль ещё не заполнен",
      description: "Здесь будет ваша профессиональная информация.",
    },
  ],
  hire: [
    {
      slug: "specialists",
      title: "Специалисты",
      icon: Search,
      empty: "Пока нет специалистов",
      description: "Здесь появятся специалисты, открытые к предложениям.",
    },
    {
      slug: "hiring",
      title: "Найм",
      icon: BriefcaseBusiness,
      empty: "Пока нет предложений о работе",
      description: "Здесь будут предложения, которые вы разместите для специалистов.",
    },
    hireMy,
    {
      slug: "team",
      title: "Команда",
      icon: UsersRound,
      empty: "Пока нет участников",
      description: "Здесь будет информация о вашей команде.",
    },
  ],
};

export function pathFor(mode: Mode, section: Section) {
  return `/${mode}/${section.slug}`;
}
