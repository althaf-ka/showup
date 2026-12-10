import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ClerkProvider } from "@clerk/react";
import { App, MissingConfiguration } from "./App";
import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-600.css";
import "./index.css";

const root = document.getElementById("root");

if (!root) {
  throw new Error("Missing ShowUp root element");
}

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY?.trim();

createRoot(root).render(
  <StrictMode>
    {publishableKey ? <ClerkProvider publishableKey={publishableKey}>
      <App />
    </ClerkProvider> : <MissingConfiguration />}
  </StrictMode>,
);
