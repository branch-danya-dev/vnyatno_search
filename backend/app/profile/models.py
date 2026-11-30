from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator


class ProfileLimits(BaseModel):
    model_config = ConfigDict(frozen=True)
    name: int = 80
    headline: int = 140
    about: int = 2000
    skills: int = 20
    skill: int = 40
    city: int = 100


LIMITS = ProfileLimits()


class ProfileDraft(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: Annotated[str, StringConstraints(min_length=1, max_length=LIMITS.name)]
    headline: Annotated[str, StringConstraints(max_length=LIMITS.headline)]
    about: Annotated[str, StringConstraints(max_length=LIMITS.about)] = ""
    skills: list[str] = Field(default_factory=list)
    city: Annotated[str, StringConstraints(max_length=LIMITS.city)] = ""

    @field_validator("skills")
    @classmethod
    def normalize_skills(cls, skills: list[str]) -> list[str]:
        unique: dict[str, str] = {}
        for item in skills:
            skill = item.strip()
            if len(skill) > LIMITS.skill:
                raise ValueError("Skill is too long")
            if skill:
                unique.setdefault(skill.lower(), skill)
        if len(unique) > LIMITS.skills:
            raise ValueError("Too many skills")
        return list(unique.values())

    @field_validator("name", "headline", "about", "city", "skills")
    @classmethod
    def valid_text(cls, value: str | list[str]) -> str | list[str]:
        for text in value if isinstance(value, list) else (value,):
            if "\x00" in text or any(0xD800 <= ord(c) <= 0xDFFF for c in text):
                raise ValueError("Invalid text")
        return value


class Profile(ProfileDraft):
    headline: Annotated[str, StringConstraints(min_length=1, max_length=LIMITS.headline)]


class ProfileResult(BaseModel):
    profile: ProfileDraft | None
    suggested_name: str
    limits: ProfileLimits = LIMITS
