import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button, Modal } from 'antd';
import { useTranslation } from 'react-i18next';
import { MAX_PANEL_TASK_LENGTH, panelTasksForRoster } from '../utils/roundtable';
import type { PanelTask } from '../types';

export function PanelTasksDialog({ roster, initial, onSave, onCancel }: {
  roster: string[];
  initial?: PanelTask[];
  onSave: (tasks: PanelTask[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const inputPrefix = useId();
  const native = typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal === 'function';
  const dialogRef = useRef<HTMLDialogElement>(null);
  const firstField = useRef<HTMLTextAreaElement>(null);
  const fallbackInvoker = useRef<HTMLElement | null>(null);
  const [draft, setDraft] = useState(() => Object.fromEntries((initial ?? []).map(entry => [entry.id, entry.task])));

  useLayoutEffect(() => {
    if (!native) {
      const focused = document.activeElement;
      fallbackInvoker.current = focused instanceof HTMLElement ? focused : null;
      return;
    }
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.returnValue = '';
    if (firstField.current) firstField.current.autofocus = true;
    dialog.showModal();
    const listeners = new AbortController();
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      // A drag from a textarea onto the backdrop also fires a click on the dialog.
      let backdropPointer: number | undefined;
      const onBackdrop = (event: PointerEvent) => {
        if (event.target !== dialog) return false;
        const rect = dialog.getBoundingClientRect();
        return event.clientX < rect.left || event.clientX > rect.right
          || event.clientY < rect.top || event.clientY > rect.bottom;
      };
      const { signal } = listeners;
      dialog.addEventListener('pointerdown', event => {
        backdropPointer = event.button === 0 && onBackdrop(event) ? event.pointerId : undefined;
      }, { signal });
      dialog.addEventListener('pointercancel', () => { backdropPointer = undefined; }, { signal });
      dialog.addEventListener('pointerup', event => {
        if (backdropPointer !== event.pointerId) return;
        backdropPointer = undefined;
        if (event.button === 0 && onBackdrop(event)) dialog.close();
      }, { signal });
    }
    return () => {
      listeners.abort();
      if (dialog.open) dialog.close();
    };
  }, [native]);

  function save() {
    const tasks = roster.map(id => ({ id, task: Object.prototype.hasOwnProperty.call(draft, id) ? draft[id] : '' }));
    onSave(panelTasksForRoster(tasks, roster));
  }

  function endFallback(action: () => void) {
    const invoker = fallbackInvoker.current;
    action();
    queueMicrotask(() => { if (invoker?.isConnected) invoker.focus(); });
  }

  const titleId = inputPrefix + 'title';
  const hintId = inputPrefix + 'hint';
  const heading = t('roundtable.panelTasks');
  const fields = (
    <div className="lt-panel-task-editor">
      <p id={hintId} className="lt-panel-task-hint">{t('roundtable.panelTasksHint')}</p>
      {roster.map((id, index) => {
        const name = t('characters.' + id + '.name');
        return (
          <div className="lt-panel-task-field" key={id}>
            <label htmlFor={inputPrefix + id}>{t('roundtable.panelTaskFor', { name })}</label>
            <textarea ref={index === 0 ? firstField : undefined} rows={2} id={inputPrefix + id}
              maxLength={MAX_PANEL_TASK_LENGTH}
              value={Object.prototype.hasOwnProperty.call(draft, id) ? draft[id] : ''}
              onChange={e => setDraft(d => ({ ...d, [id]: e.target.value }))} />
          </div>
        );
      })}
    </div>
  );

  if (!native) return (
    <Modal open centered title={heading} okText={t('common.save')} cancelText={t('common.cancel')}
      onCancel={() => endFallback(onCancel)} onOk={() => endFallback(save)}
      afterOpenChange={open => { if (open) firstField.current?.focus(); }}>
      {fields}
    </Modal>
  );

  return (
    <dialog ref={dialogRef} {...({ closedby: 'any' } as Record<string, string>)} className="lt-panel-task-dialog" aria-labelledby={titleId} aria-describedby={hintId}
      onClose={() => {
        const dialog = dialogRef.current;
        if (!dialog || dialog.open) return;
        if (dialog.returnValue === 'save') save();
        else onCancel();
      }}>
      <form method="dialog" className="lt-panel-task-form">
        <h1 className="lt-panel-task-title" id={titleId}>{heading}</h1>
        {fields}
        <div className="lt-panel-task-actions">
          <Button htmlType="submit" value="cancel">{t('common.cancel')}</Button>
          <Button htmlType="submit" type="primary" value="save">{t('common.save')}</Button>
        </div>
      </form>
    </dialog>
  );
}
