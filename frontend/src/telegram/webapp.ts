interface WebApp {
  BackButton?: {
    onClick(cb: () => void): void;
    offClick(cb: () => void): void;
    show(): void;
    hide(): void;
  };
  isVerticalSwipesEnabled?: boolean;
  enableVerticalSwipes?(): void;
  disableVerticalSwipes?(): void;
  initData: string;
  openInvoice?(url: string, callback: (status: string) => void): void;
  platform: string;
  isActive?: boolean;
  colorScheme: "light" | "dark";
  isVersionAtLeast(version: string): boolean;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  setBottomBarColor(color: string): void;
  enableClosingConfirmation?(): void;
  disableClosingConfirmation?(): void;
  ready(): void;
  expand(): void;
  onEvent(event: "themeChanged" | "activated" | "deactivated", callback: () => void): void;
  offEvent(event: "themeChanged" | "activated" | "deactivated", callback: () => void): void;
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

export function setTelegramSurface(app: WebApp) {
  const root = document.documentElement;
  const surface = root.hasAttribute("data-welcome")
    ? "#0d0d0d"
    : getComputedStyle(root).getPropertyValue("--work-canvas").trim();
  if (app.isVersionAtLeast("6.1")) app.setBackgroundColor(surface);
  if (app.isVersionAtLeast("6.9")) app.setHeaderColor(surface);
  if (app.isVersionAtLeast("7.10")) app.setBottomBarColor(surface);
}

export function connectTelegram(app: WebApp) {
  const root = document.documentElement;
  const update = () => {
    root.dataset.telegramTheme = app.colorScheme;
    setTelegramSurface(app);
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

// The launch fragment belongs to this opening. The SDK can also restore parameters
// from its own session storage when the host opens a document without a fragment.
export function launchCredentials(): string {
  const params = new URLSearchParams(window.location.hash.slice(1));
  return params.get("tgWebAppData") ?? telegramApp()?.initData ?? "";
}
