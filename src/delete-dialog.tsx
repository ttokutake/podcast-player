import { useEffect, useRef } from "react";

export function DeleteDialog({
  kind,
  title,
  onCancel,
  onConfirm,
}: {
  kind: "show" | "episode";
  title: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    cancel.current?.focus();
    return () => element?.close();
  }, []);

  function dismiss() {
    dialog.current?.close();
    onCancel();
  }

  return (
    <dialog
      ref={dialog}
      className="delete-dialog"
      aria-labelledby="delete-heading"
      aria-describedby="delete-target delete-description"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <h2 id="delete-heading">削除して良いですか？</h2>
      <p id="delete-target" className="delete-target">
        {title}
      </p>
      <p id="delete-description">
        {kind === "show"
          ? "この番組のプレイリスト項目、再生履歴、保存済み音声も削除します。"
          : "このエピソードをプレイリストから削除します。"}
      </p>
      <div className="delete-actions">
        <button
          ref={cancel}
          type="button"
          className="toolbar-button"
          onClick={dismiss}
        >
          キャンセル
        </button>
        <button
          type="button"
          className="toolbar-button delete-confirm"
          onClick={() => {
            dialog.current?.close();
            onConfirm();
          }}
        >
          削除
        </button>
      </div>
    </dialog>
  );
}
