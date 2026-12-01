import { expect, type Page, test } from "@playwright/test";
import type { Data, Kind, Offer } from "../src/offer/model";
import { loginFixture } from "./loginFixture";
import { returningVisitor } from "./returningVisitor";

test.use({ storageState: returningVisitor, reducedMotion: "reduce" });

async function setup(page: Page, kind: Kind) {
  const team = "00000000-0000-4000-8000-000000000001";
  const id = "00000000-0000-4000-8000-000000000002";
  const path = `/api/v1/me/teams/${team}/offers/${id}`;
  const cash = { minimum: "100", maximum: "200", currency: "RUB", unit: "месяц" };
  const common = {
    title: "Инженер",
    direction: "Разработка",
    brief: "Сервис",
    description: "",
    openings: null,
    tasks: "",
    duties: "",
    required_skills: "",
    preferred_skills: "",
    experience: "",
    no_experience: false,
    level: "",
    employment: "project" as const,
    work_format: "remote" as const,
    location: "",
    schedule: "",
    workload: "",
    relocation: null,
    duration: "",
    conditions: "",
    reply_time: "Два дня",
    steps: [{ name: "Встреча", purpose: "Обсудить опыт", duration: "30 минут", format: "Видео" }],
    assignment: {
      kind: "none" as const,
      purpose: "",
      duration: "",
      description: "",
      terms: "",
      amount: null,
      currency: null,
    },
  };
  const data: Data =
    kind === "job"
      ? {
          ...common,
          kind,
          salary: {
            ...cash,
            tax: "net",
            trial: "none",
            trial_min: null,
            trial_max: null,
            bonus: "",
          },
        }
      : {
          ...common,
          kind,
          deliverable: "Прототип",
          payments: [
            { kind: "equity", cash: null, terms: "2% по итогам запуска", no_guarantee: false },
            { kind: "fixed", cash, terms: "", no_guarantee: false },
          ],
        };
  const state = { expired: false, saves: 0, logins: 0 };
  let row: Offer = {
    id,
    team_id: team,
    team_name: "Студия",
    team_status: "published",
    data,
    status: "draft",
    expired: false,
    revision: 1,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    published_at: null,
    expires_at: null,
    closed_at: null,
  };
  await page.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: 'window.Telegram={WebApp:{initData:"fixture",platform:"android",ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return false}}}',
    }),
  );
  await page.route("**/api/v1/auth/telegram", (r) => {
    state.logins++;
    return r.fulfill({
      json: {
        ...loginFixture,
        access_token: String(state.logins).padStart(43, "s"),
        expires_in: 60,
      },
    });
  });
  await page.route(`**${path}*`, (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: row });
    if (state.expired) {
      state.expired = false;
      return r.fulfill({ status: 401, json: { error: { message: "Сессия истекла." } } });
    }
    const next = r.request().postDataJSON() as Data;
    const pay = next.kind === "job" ? next.salary : next.payments[1].cash;
    const field =
      pay?.currency === "RUBB" ? "currency" : pay?.minimum === "12.345" ? "minimum" : null;
    if (field) {
      const path = next.kind === "job" ? ["salary", field] : ["payments", 1, "cash", field];
      const label = field === "currency" ? "Валюта" : "Минимум";
      const message =
        field === "currency"
          ? "Укажите три латинские буквы, например RUB."
          : "Укажите денежную сумму цифрами, до двух знаков после точки.";
      return r.fulfill({
        status: 422,
        json: { error: { message: `${label}: ${message}`, fields: [{ path, label, message }] } },
      });
    }
    row = { ...row, data: next, revision: row.revision + 1 };
    state.saves++;
    return r.fulfill({ json: row });
  });
  await page.goto(`/hire/hiring/${team}/${id}/edit`);
  await expect(page.getByLabel("Должность или роль", { exact: true })).toBeVisible();
  return { state, saved: () => row };
}

for (const kind of ["job", "project"] as const) {
  for (const field of ["minimum", "currency"] as const) {
    test(`${kind}: rejected ${field} is explained at the field and retains input`, async ({
      page,
    }) => {
      const { state, saved } = await setup(page, kind);
      await page
        .locator("summary")
        .filter({ hasText: /^Вознаграждение$/ })
        .click();
      const input = page.getByLabel(
        field === "currency" ? "Валюта (RUB, USD…)" : "Гарантированная сумма от",
        { exact: true },
      );
      const invalid = field === "currency" ? "RUBB" : "12.345";
      await input.fill(invalid);
      await page.getByRole("button", { name: "Сохранить", exact: true }).click();
      await expect(page.getByRole("alert")).toContainText(field === "currency" ? "три" : "двух");
      await expect(input).toHaveValue(invalid);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      const description = await input.getAttribute("aria-describedby");
      expect(description).toBeTruthy();
      await expect(page.locator(`[id="${description}"]`)).toContainText(
        field === "currency" ? "3" : "двух",
      );
      expect(state.saves).toBe(0);
      expect(saved().status).toBe("draft");
      await input.fill(field === "currency" ? "RUB" : "123.45");
      await expect(input).toHaveAttribute("aria-invalid", "false");
      await expect(page.getByRole("alert")).toHaveCount(0);
      // Change another field even if the corrected currency equals its saved value.
      await page
        .getByLabel("Должность или роль", { exact: true })
        .fill("Сохранено после исправления");
      await page.getByRole("button", { name: "Сохранить и посмотреть", exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "Сохранено после исправления", exact: true }),
      ).toBeVisible();
      expect(state.saves).toBe(1);
    });
  }
  for (const trigger of ["401", "timer"] as const) {
    test(`${kind}: ${trigger} restores offer edits without saving or publishing`, async ({
      page,
    }) => {
      await page.clock.install();
      const { state, saved } = await setup(page, kind);
      const title = page.getByLabel("Должность или роль", { exact: true });
      await title.fill("Несохранённая роль");
      if (trigger === "timer") await page.clock.fastForward(61000);
      else {
        state.expired = true;
        await page.getByRole("button", { name: "Сохранить", exact: true }).click();
      }
      await expect(page.getByRole("alert")).toContainText("Сессия истекла");
      await page.getByRole("button", { name: "Повторить", exact: true }).click();
      await expect(title).toHaveValue("Несохранённая роль");
      expect(state.saves).toBe(0);
      expect(saved().data.title).toBe("Инженер");
      expect(saved().status).toBe("draft");
      await page.getByRole("button", { name: "Сохранить и посмотреть", exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "Несохранённая роль", exact: true }),
      ).toBeVisible();
      expect(state.saves).toBe(1);
      expect(saved().status).toBe("draft");
    });
  }
}
