import { friendlyDate, dueStatus, overdueText } from "../../lib/dates";

// A due date in words ("Tomorrow", "Thu 24 Dec"). Only an overdue date is coloured.
// `overdueStyle="count"` says "2 days overdue" instead of the date.
export default function DueDate({ date, overdueStyle = "date", className = "" }) {
  if (!date) return null;
  const status = dueStatus(date);
  const label = status === "overdue" && overdueStyle === "count" ? overdueText(date) : friendlyDate(date);
  const full = new Date(String(date).slice(0, 10) + "T00:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return (
    <span className={"due " + className} data-due={status} title={status === "overdue" ? `Overdue — was due ${full}` : `Due ${full}`}>
      {label}
    </span>
  );
}
