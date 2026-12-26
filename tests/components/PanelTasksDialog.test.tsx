import { cleanup, fireEvent, render } from '@testing-library/react';
import i18n from '../../src/i18n';
import { PanelTasksDialog } from '../../src/components/PanelTasksDialog';

describe('PanelTasksDialog native light-dismiss', () => {
  const originalShowModal = HTMLDialogElement.prototype.showModal;
  const originalClose = HTMLDialogElement.prototype.close;

  beforeEach(async () => {
    await i18n.changeLanguage('en');
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement, value?: string) {
      if (value !== undefined) this.returnValue = value;
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  });

  afterEach(() => {
    cleanup(); // Unmount open dialogs while close() is still available.
    HTMLDialogElement.prototype.showModal = originalShowModal;
    HTMLDialogElement.prototype.close = originalClose;
  });

  const outside = { pointerId: 1, button: 0, clientX: 20, clientY: 20 };
  const inside = { ...outside, clientX: 200, clientY: 200 };

  function openDialog() {
    const onCancel = vi.fn();
    const onSave = vi.fn();
    const { container } = render(
      <PanelTasksDialog roster={['socrates', 'confucius']} onSave={onSave} onCancel={onCancel} />,
    );

    const dialog = container.querySelector('dialog')!;
    expect(dialog).toHaveAttribute('closedby', 'any');
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
      top: 100, left: 100, bottom: 300, right: 400, width: 300, height: 200, x: 100, y: 100, toJSON: () => ({}),
    });

    return { dialog, onCancel, onSave };
  }

  it('cancels only on a backdrop click when closedBy is unsupported', () => {
    const { dialog, onCancel, onSave } = openDialog();
    fireEvent.pointerDown(dialog, inside);
    fireEvent.pointerUp(dialog, inside);
    fireEvent.click(dialog, inside);
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.pointerDown(dialog, outside);
    fireEvent.pointerUp(dialog, outside);
    fireEvent.click(dialog, outside);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('keeps the draft when a text selection ends on the backdrop', () => {
    const { dialog, onCancel } = openDialog();
    const field = dialog.querySelector('textarea')!;
    fireEvent.change(field, { target: { value: 'Unsaved draft' } });
    fireEvent.pointerDown(field, inside);
    fireEvent.pointerUp(dialog, outside);
    // The common ancestor receives the click even though the drag began in the field.
    fireEvent.click(dialog, outside);
    expect(onCancel).not.toHaveBeenCalled();
    expect(dialog.open).toBe(true);
    expect(field.value).toBe('Unsaved draft');
  });

  it('ignores cancelled pointers and drags from the backdrop into the dialog', () => {
    const { dialog, onCancel } = openDialog();
    fireEvent.pointerDown(dialog, outside);
    fireEvent.pointerCancel(dialog, outside);
    fireEvent.pointerUp(dialog, outside);
    fireEvent.click(dialog, outside);
    fireEvent.pointerDown(dialog, outside);
    fireEvent.pointerUp(dialog, inside);
    fireEvent.click(dialog, inside);
    fireEvent.pointerDown(dialog, outside);
    fireEvent.pointerUp(dialog, { ...outside, pointerId: 2 });
    expect(onCancel).not.toHaveBeenCalled();
  });
});
