import { type ReactNode, useEffect, useRef } from "react";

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
  return (
    <Dialog
      heading={
        refresh ? "音声を再ダウンロードしますか？" : "削除して良いですか？"
      }
      onClose={onCancel}
      confirm={{ refresh, onConfirm }}
    >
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
    </Dialog>
  );
}

export function DescriptionDialog({
  description,
  onClose,
}: {
  description?: string;
  onClose: () => void;
}) {
  return (
    <Dialog heading="エピソードの詳細" onClose={onClose}>
      <p className="episode-description">
        {typeof description === "string" && description.trim()
          ? description
          : "このエピソードには説明文がありません。"}
      </p>
    </Dialog>
  );
}

function Dialog({
  heading,
  children,
  onClose,
  confirm,
}: {
  heading: string;
  children: ReactNode;
  onClose: () => void;
  confirm?: { refresh: boolean; onConfirm: () => void };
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
    onClose();
  }

  return (
    <dialog
      ref={dialog}
      className={confirm ? "delete-dialog" : "delete-dialog details-dialog"}
      aria-labelledby="delete-heading"
      aria-describedby={
        confirm ? "delete-target delete-description" : undefined
      }
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <h2 id="delete-heading">{heading}</h2>
      {children}
      <div className="delete-actions">
        <button
          ref={cancel}
          type="button"
          className="toolbar-button"
          onClick={dismiss}
        >
          {confirm ? "キャンセル" : "閉じる"}
        </button>
        {confirm && (
          <button
            type="button"
            className={
              confirm.refresh
                ? "toolbar-button refresh-confirm"
                : "toolbar-button delete-confirm"
            }
            onClick={() => {
              dialog.current?.close();
              confirm.onConfirm();
            }}
          >
            {confirm.refresh ? "再ダウンロード" : "削除"}
          </button>
        )}
      </div>
    </dialog>
  );
}
