import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { restoreTheme } from "./lib/theme.ts";
import "./index.css";

async function mountApp(): Promise<void> {
  if (import.meta.env.DEV && !window.lockin) {
    const { installPreviewBridgeIfNeeded } = await import("./dev/preview-bridge.ts");
    installPreviewBridgeIfNeeded();
  }

  restoreTheme();

  const rootElement = document.getElementById("root");
  if (!rootElement) {
    throw new Error("Root element #root not found");
  }

  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void mountApp();
