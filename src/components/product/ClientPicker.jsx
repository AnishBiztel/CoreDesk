import { clientLabel } from "../../lib/roadmap";

// A client <select>: the selected product's clients first, then everyone else.
export default function ClientPicker({ clients, productId, value, onChange, placeholder = "Pick a client", exclude = [], className = "input", ...rest }) {
  const list = clients
    .filter((c) => !exclude.includes(c.id))
    .sort((a, b) => clientLabel(a).localeCompare(clientLabel(b)));
  const mine = productId ? list.filter((c) => c.productId === productId) : list;
  const other = productId ? list.filter((c) => c.productId !== productId) : [];
  const option = (c) => <option key={c.id} value={c.id}>{clientLabel(c)}</option>;

  return (
    <select className={className} value={value} onChange={(e) => onChange(e.target.value)} {...rest}>
      <option value="">{placeholder}</option>
      {other.length && mine.length ? (
        <>
          <optgroup label="This product's clients">{mine.map(option)}</optgroup>
          <optgroup label="Other clients">{other.map(option)}</optgroup>
        </>
      ) : (
        [...mine, ...other].map(option)
      )}
    </select>
  );
}
