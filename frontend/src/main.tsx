import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { lastPath } from "./navigation/history";
import { hireMy, pathFor, sections } from "./navigation/sections";
import { TelegramStatus } from "./telegram/TelegramStatus";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { Shell } from "./ui/Shell";
import "@fontsource-variable/manrope/cyrillic.css";
import "@fontsource-variable/manrope/latin.css";
import "./styles.css";
import { fitViewport } from "./telegram/viewport";

function Resume() {
  return <Navigate replace to={lastPath()} />;
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");

const stopViewport = fitViewport();
if (import.meta.hot) import.meta.hot.dispose(stopViewport);

createRoot(root).render(
  <ErrorBoundary>
    <BrowserRouter>
      <div className="app">
        <TelegramStatus />
        <Routes>
          {(["work", "hire"] as const).flatMap((mode) =>
            sections[mode].map((section) => (
              <Route
                key={pathFor(mode, section)}
                path={pathFor(mode, section)}
                element={<Shell mode={mode} section={section} />}
              />
            )),
          )}
          <Route
            path="/hire/my/profile"
            element={<Shell mode="hire" section={hireMy} personalProfile />}
          />
          <Route path="*" element={<Resume />} />
        </Routes>
      </div>
    </BrowserRouter>
  </ErrorBoundary>,
);
