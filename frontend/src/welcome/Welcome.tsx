import { Koi } from "./Koi";

interface Props {
  busy: boolean;
  leaving: boolean;
  error?: string;
  activate: () => void;
}

export function Welcome({ busy, leaving, error, activate }: Props) {
  return (
    <main className="welcome" data-leaving={leaving || undefined} aria-labelledby="welcome-heading">
      <Koi />
      <div className="welcome-layout">
        <h1 id="welcome-heading" className="welcome-slogan">
          Дело найдётся.
        </h1>
        <div className="welcome-action">
          {error && (
            <p id="welcome-error" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            onClick={activate}
            disabled={busy}
            aria-busy={busy}
            aria-describedby={error ? "welcome-error" : undefined}
          >
            {error ? "Повторить" : "Продолжить"}
          </button>
        </div>
        <p className="welcome-brand">внятно.</p>
      </div>
    </main>
  );
}
