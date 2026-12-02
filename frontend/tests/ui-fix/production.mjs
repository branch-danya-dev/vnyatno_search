import assert from "node:assert/strict";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect } from "@playwright/test";

const out = resolve("test-results/ui-fix");
const button = (p, name) => p.getByRole("button", { name, exact: true });
const field = (p, name) => p.getByLabel(name, { exact: true });
export async function captureWorkspace(open, person, employer, origin) {
  await mkdir(out, { recursive: true });
  const offered = (await person.api("/discovery/offers")).items.find((x) => x.kind === "job");
  assert.ok(offered);
  await person.api("/me/favorites/work/offer/" + offered.id, "PUT");
  await employer.api("/me/favorites/hire/resume/" + person.primary.id, "PUT");
  await employer.api("/communication/rooms", "POST", {
    mode: "hire",
    kind: "resume",
    target: person.primary.id,
    text: "Хотим обсудить поддержку клиентских сервисов.",
    key: crypto.randomUUID(),
  });
  for (const theme of ["light", "dark"]) {
    const applicant = await open(person, theme),
      hiring = await open(employer, theme);
    for (const path of [
      "work/feed",
      "work/portfolio",
      "work/chats",
      "work/profile",
      "work/saved",
      "hire/specialists",
      "hire/hiring",
      "hire/chats",
      "hire/team",
      "hire/saved",
    ]) {
      const p = path.startsWith("hire/") ? hiring.p : applicant.p;
      await p.goto(origin + "/" + path);
      await p.locator(".header-inner").waitFor();
      await p.waitForLoadState("networkidle");
      if (path.endsWith("chats")) {
        await button(p, "Запросы").click();
        await expect(p.locator(".comm-row").first()).toBeVisible();
      }
      await p.evaluate(() => document.fonts.ready);
      await p.screenshot({ path: resolve(out, theme + "-" + path.replace("/", "-") + ".png") });
      if (path === "work/feed" || path === "work/chats") {
        const trigger =
          path === "work/feed" ? button(p, "Расширенные фильтры") : p.locator(".comm-load");
        await trigger.click();
        await expect(p.getByRole("dialog")).toBeVisible();
        await p.screenshot({
          path: resolve(
            out,
            theme + "-" + (path === "work/feed" ? "filters" : "capacity") + ".png",
          ),
          animations: "disabled",
        });
        await button(p, "Закрыть").click();
        await expect(trigger).toBeFocused();
      }
    }
    await applicant.ctx.close();
    await hiring.ctx.close();
  }
  const { p, ctx } = await open(person, "dark", true);
  const measurements = [];
  for (const [width, height] of [
    [320, 600],
    [360, 740],
    [390, 844],
    [430, 820],
    [1024, 720],
    [320, 460],
  ]) {
    await p.setViewportSize({ width, height });
    await button(p, "Ищу работу").click();
    const geometry = () =>
      p.locator(".header-inner").evaluate((el) =>
        [el, el.querySelector(".modes"), el.querySelector('[aria-label="Сохранённое"]')].map(
          (e) => {
            const r = e.getBoundingClientRect();
            return [r.x, r.y, r.width, r.height];
          },
        ),
      );
    const before = await geometry();
    await button(p, "Ищу специалистов").click();
    await expect.poll(geometry).toEqual(before);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
    measurements.push({ width, height, header: before });
  }
  await writeFile(resolve(out, "header-geometry.json"), JSON.stringify(measurements, null, 2));
  await ctx.close();
  await rename(await p.video().path(), resolve(out, "01-modes.webm"));
  for (const kind of ["resume", "case"]) {
    const row = await person.api(kind === "resume" ? "/me/resumes" : "/me/portfolio/cases", "POST");
    const url =
      origin +
      (kind === "resume"
        ? "/work/profile/resumes/" + row.id + "/edit"
        : "/portfolio/" + row.id + "/edit");
    const creation = await open(person, "light", true),
      q = creation.p;
    await q.goto(url);
    if (kind === "resume") {
      await field(q, "Имя").fill("Анна");
      await field(q, "Фамилия").fill("Соколова");
      await field(q, "Желаемая должность").fill("Аналитик процессов");
    } else {
      await field(q, "Название кейса").fill("Единый порядок передачи");
      await field(q, "Направление").fill("Сервисные процессы");
      await field(q, "Краткое описание").fill("Исследование повторных обращений в поддержку.");
    }
    await button(q, "Далее").click();
    if (kind === "resume") {
      await field(q, "Без опыта работы").check();
      await field(q, "Навыки, по одному на строке").fill("Анализ процессов");
    } else {
      await field(q, "Ваша роль или вклад").fill("Аналитик");
      await button(q, "Добавить блок").click();
      await field(q, "Текст блока").fill("Проверила причины эскалаций и обновила регламент.");
    }
    await button(q, "Далее").click();
    await expect(q.getByText("Шаг 3 из 5")).toBeVisible();
    await q.reload();
    await expect(q.getByText("Шаг 3 из 5")).toBeVisible();
    if (kind === "resume") {
      await field(q, "Удалённо").check();
      await field(q, "Полная занятость").check();
      await field(q, "Ожидаемый доход").fill("170000");
    }
    await button(q, "Далее").click();
    if (kind === "case")
      await field(q, "Полученный результат").fill(
        "Вторая линия принимает обращение с полным набором данных.",
      );
    await button(q, "Далее").click();
    await expect(q.getByText("Шаг 5 из 5")).toBeVisible();
    await button(q, "Завершить создание").click();
    await expect(button(q, kind === "resume" ? "Условия работы" : "Основное")).toBeVisible();
    await creation.ctx.close();
    await rename(await q.video().path(), resolve(out, "02-create-" + kind + ".webm"));
    const edit = await open(person, "dark", true),
      e = edit.p;
    await e.goto(url);
    await button(e, kind === "resume" ? "Условия работы" : "Основное").click();
    const label = kind === "resume" ? "Город" : "Название кейса",
      value = kind === "resume" ? "Казань" : "Передача обращений между линиями";
    await field(e, label).fill(value);
    await button(e, "Сохранить изменения").click();
    await expect(
      e.getByText(kind === "resume" ? "Изменения сохранены." : "Кейс сохранён.", { exact: true }),
    ).toBeVisible();
    await e.reload();
    await expect(field(e, label)).toHaveValue(value);
    await edit.ctx.close();
    await rename(await e.video().path(), resolve(out, "03-edit-" + kind + ".webm"));
  }
}
