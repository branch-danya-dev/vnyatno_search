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
      <div className="welcome-layout">
        <p className="welcome-brand">внятно.</p>
        <Koi />
        <div className="welcome-copy">
          <h1 id="welcome-heading">
            Работа на
            <br />
            понятных условиях.
          </h1>
          <p>
            Ищи работу. Собирай команду.
            <br />
            Показывай, что умеешь.
          </p>
        </div>
        <div className="welcome-action">
          {error && <p role="alert">{error}</p>}
          <button type="button" onClick={activate} disabled={busy} aria-busy={busy}>
            <span>{error ? "Повторить" : "Продолжить"}</span>
            {busy ? (
              <span className="welcome-spinner" aria-hidden="true" />
            ) : (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                aria-hidden="true"
              >
                <path d="M3 12h17m-6-6 6 6-6 6" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </main>
  );
}
