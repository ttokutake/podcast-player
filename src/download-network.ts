function networkConnection() {
  return (
    navigator as Navigator & {
      connection?: EventTarget & { type?: string };
    }
  ).connection;
}

export function isCellularConnection() {
  return networkConnection()?.type === "cellular";
}

export async function withDownloadConnection<T>(
  signal: AbortSignal,
  download: (signal: AbortSignal) => Promise<T>,
) {
  const connection = networkConnection();
  const controller = new AbortController();
  const check = () => {
    if (isCellularConnection()) controller.abort();
  };
  connection?.addEventListener("change", check);
  try {
    check();
    const downloadSignal = AbortSignal.any([signal, controller.signal]);
    downloadSignal.throwIfAborted();
    return await download(downloadSignal);
  } finally {
    connection?.removeEventListener("change", check);
  }
}
