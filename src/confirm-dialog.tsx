import { useEffect, useRef } from "react";

export function ConfirmDialog({
  kind,
  title,
  onCancel,
  onConfirm,
}: {
  kind: "show" | "episode" | "redownload";
  title: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const refresh = kind === "redownload";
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
      <h2 id="delete-heading">
        {refresh ? "音声を再ダウンロードしますか？" : "削除して良いですか？"}
      </h2>
      <p id="delete-target" className="delete-target">
        {title}
      </p>
      <p id="delete-description">
        {refresh
          ? "再生位置と履歴を残し、取得に成功したら保存済みの音声を置き換えます。"
          : kind === "show"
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
          className={
            refresh
              ? "toolbar-button refresh-confirm"
              : "toolbar-button delete-confirm"
          }
          onClick={() => {
            dialog.current?.close();
            onConfirm();
          }}
        >
          {refresh ? "再ダウンロード" : "削除"}
        </button>
      </div>
    </dialog>
  );
}
