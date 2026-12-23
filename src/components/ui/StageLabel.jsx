// A client's stage as a small coloured dot plus plain text. Colours live in styles/ui.css.
export default function StageLabel({ stage, churned }) {
  const value = churned ? "Churned" : stage || "Lead";
  return <span className="stage-pill" data-stage={value}>{value}</span>;
}
