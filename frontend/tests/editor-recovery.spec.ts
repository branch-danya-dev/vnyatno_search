import { expect, type Page, test } from "@playwright/test";
import { loginFixture } from "./loginFixture";
import { returningVisitor } from "./returningVisitor";

test.use({ storageState: returningVisitor, reducedMotion: "reduce" });

const resume = {
  first_name: "Ира",
  last_name: "Ли",
  city: "",
  about: "",
  position: "Инженер",
  specialization: "",
  level: "",
  skills: [],
  salary: null,
  currency: "RUB",
  tax: "net",
  employment: [],
  formats: [],
  relocation: null,
  no_experience: true,
  experience: [],
  education: [],
  languages: [],
  certificates: [],
  links: [],
  extra: "",
};
const team = {
  kind: "organization",
  name: "Студия",
  activity: "Дизайн",
  brief: "",
  description: "",
  location: "",
  size: "",
  website: "",
  links: [],
  legal_name: "",
  founded_year: null,
  industry: "",
};

async function setup(page: Page, kind: "resume" | "team") {
  const id = "00000000-0000-4000-8000-000000000001";
  const api = `/api/v1/me/${kind === "resume" ? "resumes" : "teams"}`;
  const edit =
    kind === "resume" ? `/work/profile/resumes/${id}/edit?section=3` : `/hire/team/${id}/edit`;
  const data: Record<string, unknown> = structuredClone(kind === "resume" ? resume : team);
  const state = { expired: false, owner: "1", revision: 1, saves: 0, logins: 0 };
  const row = () => ({
    id,
    data,
    status: "draft",
    revision: state.revision,
    has_photo: false,
    has_logo: false,
    experience_months: 0,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    published_at: null,
  });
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
        account_id: state.owner,
        access_token: String(state.logins).padStart(43, "s"),
        expires_in: 60,
      },
    });
  });
  await page.route(`**${api}`, (r) =>
    r.fulfill({ json: kind === "resume" ? [] : { teams: [], active_id: null } }),
  );
  await page.route(`**${api}/${id}*`, (r) => {
    if (state.owner !== "1")
      return r.fulfill({ status: 404, json: { error: { message: "Запись недоступна." } } });
    if (r.request().method() === "GET") return r.fulfill({ json: row() });
    if (state.expired) {
      state.expired = false;
      return r.fulfill({ status: 401, json: { error: { message: "Сессия истекла." } } });
    }
    if (new URL(r.request().url()).searchParams.get("version") !== String(state.revision))
      return r.fulfill({
        status: 409,
        json: { error: { message: "Запись изменилась. Откройте актуальную версию." } },
      });
    const next = r.request().postDataJSON();
    const long = kind === "resume" ? "about" : "description";
    if (next[long].length > 4000) {
      const label = kind === "resume" ? "О себе" : "Подробное описание";
      return r.fulfill({
        status: 422,
        json: {
          error: {
            message: `${label}: Не более 4000 символов.`,
            fields: [{ path: [long], label, message: "Не более 4000 символов." }],
          },
        },
      });
    }
    Object.assign(data, next);
    state.revision++;
    state.saves++;
    return r.fulfill({ json: row() });
  });
  await page.goto(edit);
  const field = page.getByLabel(kind === "resume" ? "Город" : "Местоположение", { exact: true });
  await expect(field).toBeVisible();
  return { state, field, data, edit };
}

for (const kind of ["resume", "team"] as const) {
  for (const trigger of ["401", "timer"] as const) {
    test(`${kind}: edits survive ${trigger} and require an explicit save after login`, async ({
      page,
    }) => {
      await page.clock.install();
      const { state, field, data } = await setup(page, kind);
      await field.fill("Несохранённый город");
      if (trigger === "timer") await page.clock.fastForward(61000);
      else {
        state.expired = true;
        await page
          .getByRole("button", {
            name: kind === "resume" ? "Сохранить изменения" : "Сохранить",
            exact: true,
          })
          .click();
      }
      await expect(page.getByRole("alert")).toContainText("Сессия истекла");
      await expect(field).toHaveCount(0);
      expect(
        await page.evaluate(() => {
          const event = new Event("beforeunload", { cancelable: true });
          window.dispatchEvent(event);
          return event.defaultPrevented;
        }),
      ).toBe(true);
      await page.getByRole("button", { name: "Повторить", exact: true }).click();
      await expect(field).toHaveValue("Несохранённый город");
      await expect(page.getByRole("status")).toContainText("правки восстановлены");
      expect(state.saves).toBe(0);
      await page
        .getByRole("button", {
          name: kind === "resume" ? "Сохранить изменения" : "Сохранить",
          exact: true,
        })
        .click();
      await expect(page.getByText("Изменения сохранены.")).toBeVisible();
      expect(data[kind === "resume" ? "city" : "location"]).toBe("Несохранённый город");
      await page.reload();
      await expect(field).toHaveValue("Несохранённый город");
      expect(state.saves).toBe(1);
    });
  }

  test(`${kind}: restoring does not overwrite concurrent changes and confirmed navigation discards edits`, async ({
    page,
  }) => {
    const { state, field, data } = await setup(page, kind);
    await field.fill("Мои правки");
    state.expired = true;
    await page
      .getByRole("button", {
        name: kind === "resume" ? "Сохранить изменения" : "Сохранить",
        exact: true,
      })
      .click();
    await expect(page.getByRole("alert")).toContainText("Сессия истекла");
    state.revision++;
    data[kind === "resume" ? "city" : "location"] = "Другое окно";
    await page.getByRole("button", { name: "Повторить", exact: true }).click();
    await expect(field).toHaveValue("Мои правки");
    await page
      .getByRole("button", {
        name: kind === "resume" ? "Сохранить изменения" : "Сохранить",
        exact: true,
      })
      .click();
    await expect(page.getByRole("alert")).toContainText("Запись изменилась");
    await expect(field).toHaveValue("Мои правки");
    expect(state.saves).toBe(0);
    page.once("dialog", (dialog) => dialog.accept());
    await page
      .getByRole("link", { name: kind === "resume" ? "← Мои резюме" : "← Команды", exact: true })
      .click();
    await expect(field).toHaveCount(0);
    await page.goBack();
    await expect(field).toHaveValue("Другое окно");
  });

  test(`${kind}: a different verified account clears recovery even with the same display name`, async ({
    page,
  }) => {
    const { state, field } = await setup(page, kind);
    await field.fill("Личные правки аккаунта A");
    state.expired = true;
    await page
      .getByRole("button", {
        name: kind === "resume" ? "Сохранить изменения" : "Сохранить",
        exact: true,
      })
      .click();
    await expect(page.getByRole("alert")).toContainText("Сессия истекла");
    state.owner = "2";
    await page.getByRole("button", { name: "Повторить", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Запись недоступна");
    await expect(page.getByText("Личные правки аккаунта A")).toHaveCount(0);
    state.owner = "1";
    await page.evaluate(() => {
      location.hash = "tgWebAppData=account-a-again";
    });
    await expect(field).toHaveValue("");
  });

  test(`${kind}: an overlong field stays intact and explains its limit`, async ({ page }) => {
    const { state } = await setup(page, kind);
    if (kind === "resume") {
      await page.getByRole("button", { name: "К разделам" }).click();
      await page.getByRole("button", { name: "Опыт и навыки" }).click();
    }
    const field = page.getByLabel(kind === "resume" ? "О себе" : "Подробное описание", {
      exact: true,
    });
    const text = "а".repeat(4001);
    await field.fill(text);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await page
      .getByRole("button", {
        name: kind === "resume" ? "Сохранить изменения" : "Сохранить",
        exact: true,
      })
      .click();
    await expect(page.getByRole("alert")).toContainText("4000");
    await expect(field).toHaveValue(text);
    await expect(page.locator(`#${await field.getAttribute("aria-describedby")}`)).toContainText(
      "4000",
    );
    await field.fill("Краткое описание");
    await expect(field).toHaveAttribute("aria-invalid", "false");
    await page
      .getByRole("button", {
        name: kind === "resume" ? "Сохранить изменения" : "Сохранить",
        exact: true,
      })
      .click();
    await expect(page.getByText("Изменения сохранены.")).toBeVisible();
    expect(state.saves).toBe(1);
  });
}
