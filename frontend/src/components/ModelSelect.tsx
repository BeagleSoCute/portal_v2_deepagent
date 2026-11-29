import { useEffect, useState } from 'react';
import { api, messageOf } from '../api';

type ModelList = { models: string[]; error: string | null };

// One request per connection per page load; the server caches the provider's answer too.
const lists = new Map<string, Promise<ModelList>>();

function modelsOf(connection: string): Promise<ModelList> {
  let list = lists.get(connection);
  if (!list) {
    list = api.connectionModels(connection).catch((error) => ({ models: [], error: messageOf(error) }));
    lists.set(connection, list);
    // A failed list is not kept, so the next visit asks again.
    void list.then((result) => result.error && lists.delete(connection));
  }
  return list;
}

/**
 * Pick a model from the ones the connection really has. Falls back to typing the name
 * when the provider will not list them.
 */
export function ModelSelect({
  connection,
  value,
  onChange,
  emptyLabel,
}: {
  connection: string | null;
  value: string;
  onChange: (model: string) => void;
  /** Offer an empty choice with this label, such as "use the main agent's model". */
  emptyLabel?: string;
}) {
  const [list, setList] = useState<ModelList | null>(null);

  useEffect(() => {
    setList(null);
    if (!connection) return;
    let live = true;
    void modelsOf(connection).then((result) => live && setList(result));
    return () => {
      live = false;
    };
  }, [connection]);

  if (!connection || (list && (list.error || list.models.length === 0))) {
    return (
      <>
        <input value={value} placeholder={emptyLabel ?? 'ชื่อ model'} onChange={(e) => onChange(e.target.value)} />
        {list?.error && <span className="hint">ดึงรายชื่อ model ไม่ได้ ({list.error}) พิมพ์ชื่อเอง</span>}
      </>
    );
  }
  if (!list) {
    return (
      <select disabled value="">
        <option value="">กำลังโหลดรายชื่อ model…</option>
      </select>
    );
  }

  const unknown = value !== '' && !list.models.includes(value);
  return (
    <>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {emptyLabel !== undefined ? (
          <option value="">{emptyLabel}</option>
        ) : (
          value === '' && (
            <option value="" disabled>
              เลือก model
            </option>
          )
        )}
        {unknown && <option value={value}>{value} (ไม่มีใน connection นี้)</option>}
        {list.models.map((model) => (
          <option key={model} value={model}>
            {model}
          </option>
        ))}
      </select>
      {unknown && <span className="field-error">connection นี้ไม่มี model ชื่อ {value} เลือกใหม่จากรายการ</span>}
    </>
  );
}
