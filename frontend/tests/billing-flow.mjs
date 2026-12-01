import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { session } from "./favorites-flow.mjs";

assert.equal(process.env.BILLING_ENV, "emulator");
const origin = "http://127.0.0.1:8081",
  B = "/billing",
  A = "/trust/staff/billing";
const compose = [
  "compose",
  "-f",
  "../docker-compose.yml",
  "-f",
  "../backend/tests/m13-compose.yml",
];
const dc = (args, input) =>
  execFileSync("docker", [...compose, ...args], { input, encoding: "utf8" }).trim();

const secret = createHmac("sha256", "WebAppData").update(process.env.BOT_TOKEN).digest();
let sequence = 200;
function signed(id) {
  const p = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: String(++sequence),
    user: JSON.stringify({ id, first_name: "Участник" }),
  });
  p.set(
    "hash",
    createHmac("sha256", secret)
      .update([...p].map(([k, v]) => k + "=" + v).join("\n"))
      .digest("hex"),
  );
  return p.toString();
}
function update(kind, order, charge, until, first = true, amount = 35, owner = 7002) {
  const n = ++sequence,
    now = Math.floor(Date.now() / 1000),
    user = { id: owner, is_bot: false, first_name: "Тест" };
  const data = { currency: "XTR", total_amount: amount, invoice_payload: order };
  if (kind === "checkout")
    return { update_id: n, pre_checkout_query: { id: "qc" + n, from: user, ...data } };
  return {
    update_id: n,
    message: {
      date: now,
      message_id: n,
      chat: { type: "private", id: owner },
      from: user,
      successful_payment: {
        ...data,
        provider_payment_charge_id: "",
        telegram_payment_charge_id: charge,
        is_recurring: true,
        is_first_recurring: first,
        subscription_expiration_date: until,
      },
    },
  };
}
function submit(u) {
  return JSON.parse(
    dc(
      ["run", "--rm", "-T", "--no-deps", "bot", "python", "/app/m13_update.py"],
      JSON.stringify(u),
    ),
  );
}
function sql(query) {
  return dc([
    "exec",
    "-T",
    "db",
    "psql",
    "-X",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    "vnyatno",
    "-d",
    process.env.POSTGRES_DB,
    "-Atc",
    query,
  ]);
}
const accounts = [7001, 7002, 7003].map((id) => signed(id));
const [finance, user, mod] = await Promise.all(accounts.map((s) => session(origin, s)));
sql("INSERT INTO trust_roles VALUES(7001,'admin'),(7003,'moderator')");
const browser = await chromium.launch();
const root = "test-results/m13";
await mkdir(root, { recursive: true });
async function open(launch) {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 880 } });
  await ctx.route("https://telegram.org/js/**", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: `window.Telegram={WebApp:{initData:${JSON.stringify(launch)},platform:'android',ready(){},expand(){},onEvent(){},offEvent(){},isVersionAtLeast(){return false},openInvoice(url,cb){window.testInvoice=url;cb(window.testInvoiceResult || 'pending')}}};`,
    }),
  );
  const p = await ctx.newPage();
  await p.goto(origin + "/billing");
  await p.getByRole("button", { name: "Продолжить", exact: true }).click();
  return p;
}
try {
  const buyer = await open(accounts[1]),
    admin = await open(accounts[0]);
  await buyer.getByText("Оформление подписки пока закрыто.").waitFor();
  await buyer.screenshot({ path: root + "/01-free.png" });
  await admin.goto(origin + "/trust/staff/billing");
  await admin.getByLabel("Стоимость в Stars").fill("35");
  await admin.getByLabel("Описание", { exact: true }).fill("Тестовый мониторинг");
  await admin.getByLabel("Условия приобретения").fill("Изолированные условия для приёмки M13.");
  await admin.getByRole("button", { name: "Создать версию тарифа" }).click();
  await admin.getByText("Текущая стоимость · 35 Stars").waitFor();
  for (const label of [
    "Тариф доступен для покупки",
    "Продажа новых подписок",
    "Применять платные права",
  ])
    await admin.getByLabel(label).check();
  await admin.getByRole("button", { name: "Сохранить доступность" }).click();
  await admin.getByText(/Продажи включены/).waitFor();
  await buyer.reload();
  await buyer.getByRole("checkbox", { name: /Принимаю условия/ }).check();
  await buyer.evaluate(() => {
    window.testInvoiceResult = "cancelled";
  });
  await buyer.getByRole("button", { name: "Оформить подписку" }).click();
  await buyer.getByText("Платёжное окно закрыто.").waitFor();
  assert.equal((await user(B)).plan, "free");
  await buyer.evaluate(() => {
    window.testInvoiceResult = "paid";
  });
  await buyer.getByRole("button", { name: "Оформить подписку" }).click();
  await buyer.getByText("Проверяем подтверждение Telegram.").waitFor();
  const invoice = await buyer.evaluate(() => window.testInvoice),
    oid = invoice.split("$test-")[1];
  assert.ok(oid);
  assert.equal((await user(B)).plan, "free");
  assert.ok(submit(update("checkout", oid)).ok);
  const now = Math.floor(Date.now() / 1000);
  assert.ok(submit(update("paid", oid, "initial", now + 30)).ok);
  await buyer.getByRole("heading", { name: "Ваш тариф · внятно плюс" }).waitFor();
  await buyer.getByRole("heading", { name: "История платежей" }).waitFor();
  await buyer.screenshot({ path: root + "/02-active.png", fullPage: true });
  await user(
    "/me/searches",
    "POST",
    {
      mode: "work",
      name: "Поиск вакансий",
      filters: { origin: "external" },
      active: true,
      notify: true,
    },
    201,
  );
  await user("/me/notification-preferences", "PUT", { work: "immediate" });
  sql(
    "UPDATE vacancy_sources SET status='active' WHERE code='jobicy'; INSERT INTO external_vacancies(source,external_id,employer,fields,url,group_key,state,valid_until) VALUES('jobicy','CI','Стенд','{\"title\":\"Аналитик\"}','https://jobicy.com/jobs/test','ci','active',now()+interval '1 day')",
  );
  dc([
    "run",
    "--rm",
    "--no-deps",
    "-T",
    "recommendation-worker",
    "python",
    "-m",
    "app.aggregation.worker",
    "--recommendations",
    "--once",
  ]);
  assert.ok((await user("/me/notifications")).some((n) => n.kind === "digest"));
  console.log("M13 A: frontend invoice, trusted update, M12 external digest.");
  const expiry = Math.max(now + 31, Math.floor(Date.now() / 1000) + 14);
  const renewal = update("paid", oid, "renew", expiry, false);
  assert.ok(submit(renewal).ok);
  assert.ok(submit(renewal).ok);
  assert.equal((await user(B + "/payments")).length, 2);
  console.log("M13 B: renewal and redelivery produce one ledger entry.");
  await buyer.reload();
  await buyer.getByRole("button", { name: "Отключить автопродление" }).click();
  await buyer.getByText("Автопродление отключено").waitFor();
  assert.equal((await user(B)).plan, "plus");
  await new Promise((resolve) =>
    setTimeout(resolve, Math.max(0, expiry * 1000 - Date.now() + 250)),
  );
  assert.equal((await user(B)).plan, "free");
  assert.equal((await user("/me/searches")).length, 1);
  for (const path of [
    "/me/resumes",
    "/me/portfolio/cases",
    "/me/favorites/work",
    "/discovery/offers?origin=external",
  ])
    await user(path);
  await user(
    "/me/searches",
    "POST",
    { mode: "work", name: "Проверка", filters: { origin: "external" }, active: true },
    403,
  );
  console.log(
    "M13 C: cancel preserves paid time, expiry stops external monitoring and retains free catalog and searches.",
  );
  const version = (await user(B)).offer.id;
  const next = await user(B + "/orders", "POST", { version, accept: true }, 201);
  assert.ok(submit(update("checkout", next.id)).ok);
  assert.ok(
    submit(update("paid", next.id, "refund-me", Math.floor(Date.now() / 1000) + 2592000)).ok,
  );
  await buyer.goto(origin + "/billing/support");
  await buyer.getByLabel("Тема").selectOption("refund");
  await buyer.getByLabel("Платёж", { exact: true }).selectOption("refund-me");
  await buyer.getByLabel("Текст обращения").fill("Возврат тестового платежа");
  await buyer.getByRole("button", { name: "Отправить обращение" }).click();
  await buyer.getByText("Ожидает рассмотрения").waitFor();
  const ticket = (await user(B + "/support"))[0];
  await mod(A + "/support/" + ticket.id + "/refund", "POST", { reason: "Проверено" }, 403);
  await admin.reload();
  await admin.getByText(/Платёж refund-me · 35 Stars/).waitFor();
  await admin.getByLabel("Ответ или основание").fill("Согласован тестовый возврат");
  await admin.getByRole("button", { name: "Подтвердить возврат" }).click();
  await admin.getByText("Возврат подтверждён Telegram.").waitFor();
  assert.equal((await user(B)).plan, "free");
  assert.equal((await finance(A)).metrics.refunded, 35);
  await finance(A + "/support/" + ticket.id + "/refund", "POST", { reason: "Повтор" }, 404);
  console.log(
    "M13 D: support case, authorized refund, entitlement correction and duplicate rejection.",
  );
  await user(B + "/orders", "POST", { version, accept: true, price: 1 }, 422);
  await user(B + "/orders", "POST", { version, accept: true, owner_id: 7003 }, 422);
  await mod(B + "/orders/" + oid, "GET", undefined, 404);
  await user(B + "/orders/" + oid + "/approve", "POST", undefined, 404);
  await mod(A, "GET", undefined, 403);
  assert.equal((await mod(B + "/payments")).length, 0);
  await admin.screenshot({ path: root + "/03-finance.png", fullPage: true });
  dc(["restart", "backend", "db"]);
  dc(["up", "-d", "--wait", "backend", "frontend"]);
  assert.equal((await user(B + "/payments")).length, 3);
  assert.equal((await finance(A)).metrics.net, 70);
  console.log(
    "M13 E: protected prices, accounts, finance roles and immutable history after restart.",
  );
} finally {
  await browser.close();
}
