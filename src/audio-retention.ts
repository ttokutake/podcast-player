const storageKey = "podcast-player:audio-retention:v1";
const retentionMs = 30 * 60 * 1000;

export function createAudioRetention() {
  let saved = new Map<string, number>();
  const pending = new Map<string, number | undefined>();

  function read() {
    try {
      const data: unknown = JSON.parse(
        localStorage.getItem(storageKey) ?? "{}",
      );
      saved = new Map(
        data && typeof data === "object" && !Array.isArray(data)
          ? Object.entries(data).filter(([, value]) => Number.isFinite(value))
          : [],
      );
    } catch {
      // ストレージを利用できないときは、最後に読み取れた値を保持する。
    }
    const deadlines = new Map(saved);
    for (const [id, expiry] of pending) {
      if (expiry === undefined) deadlines.delete(id);
      else deadlines.set(id, expiry);
    }
    return deadlines;
  }

  function update(id: string, expiry?: number) {
    if (expiry === undefined && !read().has(id)) return;
    pending.set(id, expiry);
    const deadlines = read();
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify(Object.fromEntries(deadlines)),
      );
      saved = deadlines;
      pending.clear();
    } catch {
      // 変更をこのページ内に保持し、別の保存期限が変わったときに保存を再試行する。
    }
  }

  return {
    read,
    retain: (id: string) => update(id, Date.now() + retentionMs),
    forget: (id: string) => update(id),
  };
}
