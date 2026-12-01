import { Link } from "react-router-dom";
import { date, useRead } from "../interaction/model";
import type { Summary } from "./Billing";

const api = "/api/v1/billing";
export function FinanceLink() {
  const r = useRead<Summary>(api);
  return r.data?.finance ? <Link to="/trust/staff/billing">Монетизация</Link> : null;
}

export function TransitionNotice() {
  const { data } = useRead<Summary>(api);
  if (!data?.transition_at) return null;
  return (
    <p>
      Постоянный мониторинг внешних вакансий входит в «внятно плюс» с {date(data.transition_at)}.{" "}
      <Link to="/billing">Условия подписки</Link>
    </p>
  );
}
