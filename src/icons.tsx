type IconName =
  | "library"
  | "inbox"
  | "queue"
  | "plus"
  | "grip"
  | "chevron"
  | "volume"
  | "play"
  | "pause"
  | "back"
  | "forward"
  | "check"
  | "undo"
  | "more"
  | "copy"
  | "trash"
  | "playlist-add"
  | "playlist-added"
  | "spinner"
  | "retry"
  | "download-ready"
  | "download-error";

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="icon"
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {name === "library" && <path d="M5 5v14m5-14v14m5-13 4 12" />}
      {name === "inbox" && (
        <path d="M4 13 7 5h10l3 8v5H4v-5Zm0 0h5l1 2h4l1-2h5" />
      )}
      {name === "queue" && <path d="M4 6h16M4 12h16M4 18h10" />}
      {name === "plus" && <path d="M12 5v14M5 12h14" />}
      {name === "grip" && (
        <path
          d="M8 5h.01M16 5h.01M8 12h.01M16 12h.01M8 19h.01M16 19h.01"
          strokeWidth="3"
        />
      )}
      {name === "chevron" && <path d="m6 15 6-6 6 6" />}
      {name === "volume" && (
        <path d="M3 9v6h4l5 4V5L7 9H3Zm12 0a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12" />
      )}
      {name === "play" && (
        <path d="M8 4.75 20 12 8 19.25Z" fill="currentColor" stroke="none" />
      )}
      {name === "pause" && <path d="M9 5v14m6-14v14" strokeWidth="3" />}
      {(name === "back" || name === "forward") && (
        <>
          <path
            d="M20 3.5v5h-5m5 0a8.5 8.5 0 1 0 .45 7"
            transform={
              name === "back" ? "translate(24 0) scale(-1 1)" : undefined
            }
          />
          <text
            x="12"
            y="15.5"
            textAnchor="middle"
            fill="currentColor"
            stroke="none"
            fontSize="8.5"
            fontWeight="750"
          >
            10
          </text>
        </>
      )}
      {name === "check" && <path d="m5 12 4.5 4.5L19 7" />}
      {name === "undo" && <path d="M9 5 4 10l5 5M4 10h10a5 5 0 0 1 0 10h-2" />}
      {name === "more" && (
        <path d="M5 12h.01m7 0h.01m7 0h.01" strokeWidth="3" />
      )}
      {name === "copy" && (
        <>
          <rect x="8" y="8" width="12" height="12" rx="2" />
          <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
        </>
      )}
      {name === "trash" && (
        <path d="M4 6h16m-14 0 1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7" />
      )}
      {(name === "playlist-add" || name === "playlist-added") && (
        <path d="M3 6h10M3 12h10M3 18h10" />
      )}
      {name === "playlist-add" && <path d="M19 1v8m-4-4h8" />}
      {name === "playlist-added" && <path d="m15.5 6 2.5 2.5L23 3" />}
      {name === "spinner" && (
        <>
          <path className="download-ring" d="M12 3a9 9 0 1 1-9 9" />
          <path d="M12 8v8m-3-3 3 3 3-3" />
        </>
      )}
      {name === "retry" && <path d="M4 10a8 8 0 1 1 1 7M4 4v6h6" />}
      {name === "download-ready" && <path d="m7 9 3 3 6-6M4 15v4h16v-4" />}
      {name === "download-error" && <path d="M12 7v5m0 3h.01M4 15v4h16v-4" />}
    </svg>
  );
}
