import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Modal } from './Modal';

export type ConfirmOptions = {
  title: string;
  /** What happens if the user goes ahead, in a sentence or two. */
  body: ReactNode;
  confirmLabel: string;
  /** The action cannot be undone, such as a delete: the button is shown in red. */
  danger?: boolean;
};

type Ask = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<Ask>(async () => false);

/** One confirm modal for the whole app, used in place of the browser's window.confirm. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const settle = useRef<((answer: boolean) => void) | null>(null);

  const ask = useCallback<Ask>(
    (next) =>
      new Promise<boolean>((resolve) => {
        settle.current?.(false);
        settle.current = resolve;
        setOptions(next);
      }),
    [],
  );

  function answer(value: boolean) {
    settle.current?.(value);
    settle.current = null;
    setOptions(null);
  }

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      {options && (
        <Modal title={options.title} onClose={() => answer(false)}>
          <div className="confirm-body">{options.body}</div>
          <div className="row end">
            <button type="button" onClick={() => answer(false)}>
              ยกเลิก
            </button>
            <button
              type="button"
              className={options.danger ? 'primary danger-fill' : 'primary'}
              autoFocus
              onClick={() => answer(true)}
            >
              {options.confirmLabel}
            </button>
          </div>
        </Modal>
      )}
    </ConfirmContext.Provider>
  );
}

export const useConfirm = () => useContext(ConfirmContext);
