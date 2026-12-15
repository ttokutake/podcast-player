import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { clearOrphanSelection } from "./library-storage";
import "./style.css";

const root = document.getElementById("root");
if (root) {
  clearOrphanSelection();
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
