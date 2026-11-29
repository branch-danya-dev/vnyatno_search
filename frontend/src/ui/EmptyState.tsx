import type { ReactNode } from "react";
import { Fluid } from "./Fluid";

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="empty" aria-label={title}>
      <Fluid />
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </section>
  );
}
