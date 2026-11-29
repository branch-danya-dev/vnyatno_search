interface WebApp {
  BackButton?: {
    onClick(cb: () => void): void;
    offClick(cb: () => void): void;
    show(): void;
    hide(): void;
  };
  initData: string;
  platform: string;
  colorScheme: "light" | "dark";
  isVersionAtLeast(version: string): boolean;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  setBottomBarColor(color: string): void;
  ready(): void;
  expand(): void;
  onEvent(event: "themeChanged", callback: () => void): void;
  offEvent(event: "themeChanged", callback: () => void): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: WebApp };
  }
}

export function telegramApp(): WebApp | undefined {
  const app = window.Telegram?.WebApp;
  return app && (app.initData || (app.platform && app.platform !== "unknown")) ? app : undefined;
}

export function connectTelegram(app: WebApp) {
  const root = document.documentElement;
  const update = () => {
    root.dataset.telegramTheme = app.colorScheme;
    const surface = getComputedStyle(root).getPropertyValue("--canvas").trim();
    if (app.isVersionAtLeast("6.1")) app.setBackgroundColor(surface);
    if (app.isVersionAtLeast("6.9")) app.setHeaderColor(surface);
    if (app.isVersionAtLeast("7.10")) app.setBottomBarColor(surface);
  };
  update();
  app.onEvent("themeChanged", update);
  app.ready();
  app.expand();
  return () => {
    app.offEvent("themeChanged", update);
    delete root.dataset.telegramTheme;
  };
}
