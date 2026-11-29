export interface Profile {
  name: string;
  headline: string;
  about: string;
  skills: string[];
  city: string;
}

export interface ProfileLimits {
  name: number;
  headline: number;
  about: number;
  skill: number;
  skills: number;
  city: number;
}

export interface ProfileResult {
  profile: Profile | null;
  suggested_name: string;
  limits: ProfileLimits;
}

export function withSkill(skills: string[], input: string) {
  const skill = input.trim();
  if (!skill || skills.some((item) => item.toLowerCase() === skill.toLowerCase())) return skills;
  return [...skills, skill];
}

export function validate(profile: Profile, limits: ProfileLimits): string {
  if (!profile.name || !profile.headline) return "Заполните имя и профессиональный заголовок.";
  for (const [key, label] of [
    ["name", "Имя"],
    ["headline", "Профессиональный заголовок"],
    ["about", "О себе"],
    ["city", "Город"],
  ] as const) {
    if ([...profile[key]].length > limits[key]) return `${label}: до ${limits[key]} символов.`;
  }
  if (profile.skills.length > limits.skills) return `Можно добавить до ${limits.skills} навыков.`;
  if (profile.skills.some((skill) => [...skill].length > limits.skill))
    return `Название навыка: до ${limits.skill} символов.`;
  return "";
}
