type IconName =
  | "plus"
  | "grip"
  | "chevron"
  | "sleep"
  | "play"
  | "pause"
  | "back"
  | "forward"
  | "check"
  | "playlist-add"
  | "trash"
  | "more"
  | "spinner"
  | "warning";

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
      {name === "plus" && <path d="M12 5v14M5 12h14" />}
      {name === "grip" && (
        <path
          d="M8 5h.01M16 5h.01M8 12h.01M16 12h.01M8 19h.01M16 19h.01"
          strokeWidth="3"
        />
      )}
      {name === "chevron" && <path d="m6 15 6-6 6 6" />}
      {name === "sleep" && (
        <>
          <path d="M10 3a9.25 9.25 0 1 0 11 11A9 9 0 0 1 10 3Z" />
          <path d="M15.5 3.5H21l-5.5 6H21" fill="none" />
        </>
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
      {name === "playlist-add" && (
        <>
          <path d="M3 5h16M3 11h8M3 17h6" />
          <path d="M17 12v9m-4.5-4.5h9" />
        </>
      )}
      {name === "trash" && (
        <path d="M4 6h16m-14 0 1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7" />
      )}
      {name === "more" && (
        <path d="M5 12h.01m7 0h.01m7 0h.01" strokeWidth="3" />
      )}
      {name === "spinner" && (
        <>
          <path className="download-ring" d="M12 3a9 9 0 1 1-9 9" />
          <path d="M12 8v8m-3-3 3 3 3-3" />
        </>
      )}
      {name === "warning" && <path d="M12 3 1.5 21h21L12 3Zm0 6v5m0 3h.01" />}
    </svg>
  );
}
