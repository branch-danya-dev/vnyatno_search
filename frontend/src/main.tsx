import { lazy, Suspense } from "react";
import { Dialog } from "./communication/Dialog";
import { Start } from "./communication/Inbox";
import { FavoriteProvider } from "./favorites/store";
import {
  NoticeDetail,
  Notices,
  NotificationMonitor,
  NotificationSettings,
} from "./recommendations/Notifications";
import { SearchEdit, SearchList, SearchResults } from "./recommendations/Searches";
import { TrustHome } from "./trust/Member";
import { RequestDetail, Staff } from "./trust/Staff";
import "./favorites/favorites.css";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, Route, RouterProvider, Routes } from "react-router-dom";
import { PublicResume } from "./discovery/PublicResume";
import { Composer } from "./interaction/Composer";
import { Inbox, Interaction } from "./interaction/Workspace";
import { lastPath } from "./navigation/history";
import { hireMy, hireOffers, hireTeam, pathFor, sections } from "./navigation/sections";
import { OfferRecord } from "./offer/OfferRecord";
import { Editor as PortfolioEditor } from "./portfolio/Editor";
import { ResumeLinks } from "./portfolio/ResumeLinks";
import { CasePage } from "./portfolio/Views";
import "./portfolio/portfolio.css";
import { PublishedTeam } from "./team/TeamRecord";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { Shell } from "./ui/Shell";
import { EntryGate } from "./welcome/EntryGate";
import "@fontsource-variable/manrope";
import "./styles.css";
import "./ui/shell.css";
import { fitViewport } from "./telegram/viewport";
import "./ui/workspace.css";

const Billing = lazy(() => import("./billing/Billing").then((m) => ({ default: m.Billing })));
const Finance = lazy(() => import("./billing/Finance").then((m) => ({ default: m.Finance })));
const ExternalVacancy = lazy(() =>
  import("./aggregation/Views").then((m) => ({ default: m.ExternalVacancy })),
);
const SourcesAdmin = lazy(() =>
  import("./aggregation/Views").then((m) => ({ default: m.SourcesAdmin })),
);

function Resume() {
  const launch = new URLSearchParams(location.search).get("tgWebAppStartParam") || "";
  const match =
    /^(notice|offer|external|resume|case|interaction|request|search)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(
      launch,
    );
  const routes: Record<string, string> = {
    notice: "notifications",
    offer: "offers",
    external: "external",
    resume: "resumes",
    case: "portfolio",
    interaction: "interactions",
    request: "trust/requests",
    search: "searches",
  };
  return (
    <Navigate
      replace
      to={
        match
          ? "/" + routes[match[1]] + "/" + match[2] + (match[1] === "search" ? "/results" : "")
          : lastPath()
      }
    />
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");

const stopViewport = fitViewport();
if (import.meta.hot) import.meta.hot.dispose(stopViewport);

const router = createBrowserRouter([
  {
    path: "*",
    element: (
      <EntryGate>
        <FavoriteProvider>
          <div className="app">
            <Routes>
              <Route path="/chats/new/:kind/:target" element={<Start />} />
              <Route path="/chats/:rid" element={<Dialog />} />
              {(["work", "hire"] as const).map((mode) => (
                <Route
                  key={mode}
                  path={"/" + mode + "/saved"}
                  element={<Shell mode={mode} section={{ ...hireMy, slug: "saved" }} />}
                />
              ))}
              {(["work", "hire"] as const).map((mode) => (
                <Route
                  key={mode}
                  path={"/" + mode + "/my"}
                  element={<Navigate replace to={"/" + mode + "/saved"} />}
                />
              ))}
              <Route path="/searches" element={<SearchList />} />
              <Route path="/searches/new" element={<SearchEdit />} />
              <Route path="/searches/:sid/edit" element={<SearchEdit />} />
              <Route path="/searches/:sid/results" element={<SearchResults />} />
              <Route path="/notifications" element={<Notices />} />
              <Route path="/notifications/:nid" element={<NoticeDetail />} />
              <Route
                path="/billing"
                element={
                  <Suspense fallback={<p>Загрузка…</p>}>
                    <Billing />
                  </Suspense>
                }
              />
              <Route
                path="/billing/support"
                element={
                  <Suspense fallback={<p>Загрузка…</p>}>
                    <Billing view="support" />
                  </Suspense>
                }
              />
              <Route
                path="/billing/terms"
                element={
                  <Suspense fallback={<p>Загрузка…</p>}>
                    <Billing view="terms" />
                  </Suspense>
                }
              />
              <Route
                path="/trust/staff/billing"
                element={
                  <Suspense fallback={<p>Загрузка…</p>}>
                    <Finance />
                  </Suspense>
                }
              />
              <Route path="/notification-settings" element={<NotificationSettings />} />
              <Route path="/trust/staff/notifications" element={<NotificationMonitor />} />
              <Route path="/trust" element={<TrustHome />} />
              <Route path="/trust/requests/:rid" element={<RequestDetail />} />
              <Route
                path="/external/:vid"
                element={
                  <Suspense fallback={<p role="status">Загрузка вакансии…</p>}>
                    <ExternalVacancy />
                  </Suspense>
                }
              />
              <Route
                path="/trust/staff/sources"
                element={
                  <Suspense fallback={<p role="status">Загрузка источников…</p>}>
                    <SourcesAdmin />
                  </Suspense>
                }
              />
              <Route path="/trust/staff" element={<Staff />} />
              <Route path="/trust/staff/:rid" element={<RequestDetail staff />} />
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
              {(["work", "hire"] as const).flatMap((mode) =>
                (["edit", "preview"] as const).map((view) => {
                  const path = mode === "work" ? "/work/profile" : "/hire/my/profile";
                  const section =
                    mode === "work" ? sections.work.find((s) => s.slug === "profile")! : hireMy;
                  return (
                    <Route
                      key={path + view}
                      path={path + "/resumes/:rid/" + view}
                      element={
                        <Shell
                          mode={mode}
                          section={section}
                          personalProfile={mode === "hire"}
                          resumeView={view}
                        />
                      }
                    />
                  );
                }),
              )}
              <Route path="/resumes/:rid" element={<PublicResume />} />
              <Route path="/portfolio/:cid" element={<CasePage />} />
              <Route path="/portfolio/:cid/edit" element={<PortfolioEditor />} />
              <Route path="/profile/resumes/:rid/portfolio" element={<ResumeLinks />} />
              <Route path="/offers/:oid/apply" element={<Composer apply />} />
              <Route path="/resumes/:rid/invite" element={<Composer apply={false} />} />
              <Route path="/interactions/:iid" element={<Interaction />} />
              <Route path="/work/profile/interactions" element={<Inbox />} />
              <Route path="/hire/hiring/:tid/:oid/candidates" element={<Inbox team />} />
              <Route path="/offers/:oid" element={<OfferRecord view="public" />} />
              {(["edit", "preview"] as const).map((view) => (
                <Route
                  key={view}
                  path={`/hire/hiring/:tid/:oid/${view}`}
                  element={<Shell mode="hire" section={hireOffers} offerView={view} />}
                />
              ))}
              <Route path="/teams/:tid" element={<PublishedTeam />} />
              {(["new", "edit", "preview"] as const).map((view) => (
                <Route
                  key={view}
                  path={view === "new" ? "/hire/team/new" : `/hire/team/:tid/${view}`}
                  element={<Shell mode="hire" section={hireTeam} teamView={view} />}
                />
              ))}
              <Route path="*" element={<Resume />} />
            </Routes>
          </div>
        </FavoriteProvider>
      </EntryGate>
    ),
  },
]);
createRoot(root).render(
  <ErrorBoundary>
    <RouterProvider router={router} />
  </ErrorBoundary>,
);
