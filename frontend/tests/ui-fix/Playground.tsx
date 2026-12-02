import { useState } from "react";
import { createRoot } from "react-dom/client";
import { createHashRouter, Link, Outlet, RouterProvider, useNavigate } from "react-router-dom";
import { SessionContext } from "../../src/api/session";
import { Dialog } from "../../src/communication/Dialog";
import { Inbox } from "../../src/communication/Inbox";
import { Editor } from "../../src/portfolio/Editor";
import { ResumeLinks } from "../../src/portfolio/ResumeLinks";
import { ResumeScreen } from "../../src/resume/ResumeScreen";
import { BottomSheet } from "../../src/ui/BottomSheet";
import { SegmentedControl, Switch } from "../../src/ui/Controls";
import { DraftStore } from "../../src/ui/drafts";
import { FileUpload } from "../../src/ui/FileUpload";
import { Input, RadioGroup } from "../../src/ui/FormControls";
import { ModeSwitch } from "../../src/ui/ModeSwitch";
import { TextField } from "../../src/ui/TextField";
import { loginFixture } from "../loginFixture";
import { existing, installFixture, reset, targets } from "./fixture";
import "../../src/styles.css";
import "../../src/ui/shell.css";
import "../../src/ui/workspace.css";
import "./playground.css";

installFixture();
const drafts = new DraftStore();
drafts.authenticate("1");
const context = { session: loginFixture, drafts, expire() {}, rename() {} };
function Frame() {
  const [theme, setTheme] = useState(document.documentElement.dataset.telegramTheme ?? "light");
  function choose(v: string) {
    document.documentElement.dataset.telegramTheme = v;
    setTheme(v);
  }
  return (
    <SessionContext.Provider value={context}>
      <div className="ui-playground">
        <header className="pg-header">
          <Link to="/">
            внятно<span>.</span>
          </Link>
          <SegmentedControl
            label="Тема"
            options={{ light: "Светлая", dark: "Тёмная" }}
            value={theme}
            change={choose}
          />
        </header>
        <main className="pg-content">
          <Outlet />
        </main>
      </div>
    </SessionContext.Provider>
  );
}
function Home() {
  const [list, setList] = useState(false);
  const nav = useNavigate(),
    [mode, setMode] = useState<"work" | "hire">("work"),
    [note, setNote] = useState(""),
    [sheet, show] = useState(false),
    [enabled, toggle] = useState(true);
  return (
    <>
      <h1>Проверка интерфейса</h1>
      <p>Демонстрационные записи можно менять. Прогресс хранится во вкладке.</p>
      <div className="pg-grid" data-list={list}>
        <section className="pg-card">
          <h2>Резюме</h2>
          <p>Ирина Серова</p>
          <h3>Сервис-менеджер</h3>
          <span>от 170 000 ₽ / месяц</span>
          <div className="record-actions">
            <Link className="button primary" to={targets.resume}>
              Открыть черновик
            </Link>
            <button
              type="button"
              className="button outline"
              onClick={() => {
                nav(existing.resume);
              }}
            >
              По разделам
            </button>
          </div>
        </section>
        <section className="pg-card">
          <h2>Кейс</h2>
          <p>Сервисные процессы</p>
          <h3>Поддержка без повторов</h3>
          <span>Текстовый кейс · Ирина Серова</span>
          <div className="record-actions">
            <Link className="button primary" to={targets.case}>
              Открыть черновик
            </Link>
            <button
              type="button"
              className="button outline"
              onClick={() => {
                nav(existing.case);
              }}
            >
              По разделам
            </button>
          </div>
        </section>
      </div>
      <section className="pg-card">
        <h2>Режимы и обращения</h2>
        <ModeSwitch mode={mode} choose={setMode} />
        <Inbox mode={mode} />
      </section>
      <section className="pg-card">
        <h2>Элементы формы</h2>
        <RadioGroup label="Представление">
          <label>
            <Input type="radio" name="display" checked={!list} onChange={() => setList(false)} />
            Карточки
          </label>
          <label>
            <Input type="radio" name="display" checked={list} onChange={() => setList(true)} />
            Список
          </label>
        </RadioGroup>
        <TextField label="Профессиональное описание" long limit={80} set={setNote} value={note} />
        <FileUpload
          label="Проверить изображение"
          accept="image/jpeg,image/png"
          upload={async (file) => {
            const bitmap = await createImageBitmap(file);
            bitmap.close();
            return true;
          }}
        />
        <Switch label="Уведомления" checked={enabled} change={toggle} />
        <button type="button" className="button outline" onClick={() => show(true)}>
          Открыть панель
        </button>
      </section>
      {sheet && (
        <BottomSheet title="Уведомления" close={() => show(false)}>
          <Switch label="Доставка в Telegram" checked={enabled} change={toggle} />
        </BottomSheet>
      )}
      <button
        type="button"
        className="button quiet"
        onClick={() => {
          reset();
          location.reload();
        }}
      >
        Восстановить примеры
      </button>
    </>
  );
}
const router = createHashRouter([
  {
    element: <Frame />,
    children: [
      { index: true, element: <Home /> },
      {
        path: "/work/profile/resumes/:rid/edit",
        element: <ResumeScreen profile="/" preview={false} />,
      },
      { path: "/portfolio/:cid/edit", element: <Editor /> },
      { path: "/profile/resumes/:rid/portfolio", element: <ResumeLinks /> },
      { path: "/chats/:rid", element: <Dialog /> },
      { path: "/work/chats", element: <Inbox mode="work" /> },
      { path: "/hire/chats", element: <Inbox mode="hire" /> },
      { path: "*", element: <Home /> },
    ],
  },
]);
const el = document.getElementById("root");
if (el) createRoot(el).render(<RouterProvider router={router} />);
