import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-600.css";
import "./index.css";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Missing ShowUp root element");
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
