import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { clearOrphanSelection } from "./library-storage";
import "./style.css";

function mount() {
  const root = document.getElementById("root");
  if (root) {
    clearOrphanSelection();
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  }
}

// Wait only while starting a manually reloaded tab, before mounting any player.
async function switchBuild(
  registered: Promise<ServiceWorkerRegistration>,
  signal: AbortSignal,
) {
  const registration = await registered;
  signal.throwIfAborted();
  await registration.update();
  signal.throwIfAborted();
  const worker = registration.installing ?? registration.waiting;
  if (!worker) return false;

  return new Promise<boolean>((resolve) => {
    const check = () => {
      if (signal.aborted || worker.state === "redundant") {
        resolve(false);
      } else if (navigator.serviceWorker.controller === worker) {
        resolve(true);
      } else if (worker.state === "installed") {
        worker.postMessage("activate-on-reload");
      }
    };
    signal.addEventListener("abort", check, { once: true });
    worker.addEventListener("statechange", check, { signal });
    navigator.serviceWorker.addEventListener("controllerchange", check, {
      signal,
    });
    check();
  });
}

async function reloadUpdatedBuild() {
  const sw = navigator.serviceWorker;
  const registered = sw.register("/sw.js");
  window.addEventListener("online", () => {
    registered.then((registration) => registration.update()).catch(() => {});
  });
  // Registration failure must not prevent ordinary online use.
  registered.catch(() => {});

  const [navigation] = performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  const guard = "podcast-player:shell-reload";
  // The one internal reload is itself reported as a reload by the browser.
  if (sessionStorage.getItem(guard)) {
    sessionStorage.removeItem(guard);
  } else if (
    navigation?.type === "reload" &&
    sw.controller &&
    navigator.onLine
  ) {
    const signal = AbortSignal.timeout(3000);
    const switched = await Promise.race([
      switchBuild(registered, signal),
      new Promise<false>((resolve) =>
        signal.addEventListener("abort", () => resolve(false)),
      ),
    ]);
    if (switched) {
      sessionStorage.setItem(guard, "1");
      location.reload();
      return true;
    }
  }
  return false;
}

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  reloadUpdatedBuild()
    .catch(() => false)
    .then((reloading) => {
      if (!reloading) mount();
    });
} else {
  mount();
}
