import { useEffect, useRef } from "react";

const prefixBytes = 64 * 1024;

// 検証済みの Blob は先頭だけを読み込み、残りは slice で切り出して保持する。
export function useNextAudio(id?: string, blob?: Blob) {
  const prepared = useRef<{ id: string; blob: Blob; url: string } | null>(null);

  useEffect(() => {
    if (!id || !blob) return;
    const reader = new FileReader();
    reader.onload = () => {
      const prefix = reader.result;
      if (!(prefix instanceof ArrayBuffer)) return;
      const audio = new Blob([prefix, blob.slice(prefix.byteLength)], {
        type: blob.type,
      });
      prepared.current = { id, blob, url: URL.createObjectURL(audio) };
    };
    reader.readAsArrayBuffer(blob.slice(0, prefixBytes));
    return () => {
      reader.onload = null;
      reader.abort();
      if (prepared.current) URL.revokeObjectURL(prepared.current.url);
      prepared.current = null;
    };
  }, [id, blob]);

  return (episodeId: string, source: Blob) => {
    const next = prepared.current;
    if (next?.id !== episodeId || next.blob !== source)
      return URL.createObjectURL(source);
    // 以降はプレイヤーがこの URL を管理し、音声の切り替え時に解放する。
    prepared.current = null;
    return next.url;
  };
}
