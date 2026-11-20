import type { JsonSchema } from '../api';

// One input per property of a params schema (guardrails, builtin tools).
// Anything it cannot draw stays editable in the JSON view.
export function ParamField({
  name,
  schema,
  value,
  onChange,
}: {
  name: string;
  schema: JsonSchema;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const current = value ?? schema.default;
  const label = schema.description ? `${name} · ${schema.description}` : name;
  if (schema.type === 'boolean') {
    return (
      <label className="check">
        <input type="checkbox" checked={current === true} onChange={(e) => onChange(e.target.checked)} />
        {label}
      </label>
    );
  }
  if (schema.type === 'integer' || schema.type === 'number') {
    return (
      <label className="field">
        {label}
        <input
          type="number"
          min={schema.minimum}
          step={schema.type === 'integer' ? 1 : 'any'}
          value={typeof current === 'number' ? current : ''}
          onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
        />
      </label>
    );
  }
  if (schema.type === 'array' && schema.items?.enum) {
    const picked = Array.isArray(current) ? (current as string[]) : [];
    return (
      <div className="row wrap" role="group" aria-label={name}>
        <span className="muted">{label}</span>
        {schema.items.enum.map((option) => (
          <label key={option} className="check">
            <input
              type="checkbox"
              checked={picked.includes(option)}
              onChange={(e) => onChange(e.target.checked ? [...picked, option] : picked.filter((p) => p !== option))}
            />
            {option}
          </label>
        ))}
      </div>
    );
  }
  if (schema.type === 'array') {
    return (
      <label className="field">
        {label} (คั่นด้วย comma)
        <input
          value={Array.isArray(current) ? current.join(', ') : ''}
          onChange={(e) =>
            onChange(
              e.target.value
                .split(',')
                .map((part) => part.trim())
                .filter(Boolean),
            )
          }
        />
      </label>
    );
  }
  if (schema.enum) {
    return (
      <label className="field">
        {label}
        <select value={typeof current === 'string' ? current : ''} onChange={(e) => onChange(e.target.value)}>
          {schema.enum.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <label className="field">
      {label}
      <input value={typeof current === 'string' ? current : ''} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
