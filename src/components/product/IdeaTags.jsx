import { isQuickWin, isPromised, isLate, shortDate, todayIso, clientLabel } from "../../lib/roadmap";

// Small labels on an idea: quick win, and any promise to a client (red once it's late).
export default function IdeaTags({ item, clients, today = todayIso() }) {
  const promised = isPromised(item);
  const late = promised && isLate(item, today);
  const found = promised && item.promise_client_id ? clients.find((c) => c.id === item.promise_client_id) : null;
  const client = found ? clientLabel(found) : "";
  if (!isQuickWin(item) && !promised) return null;
  return (
    <span className="rm-tags">
      {isQuickWin(item) && <span className="rm-tag win">Quick win</span>}
      {promised && (
        <span className={"rm-tag " + (late ? "late" : "promise")}>
          {late ? "Late: " : ""}promised{client ? ` to ${client}` : ""} · {shortDate(item.promise_date)}
        </span>
      )}
    </span>
  );
}
