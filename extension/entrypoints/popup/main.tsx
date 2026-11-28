import React from "react";

import ReactDOM from "react-dom/client";

import { followSystemTheme } from "@/lib/theme";

import App from "./App.tsx";

import "@fontsource-variable/public-sans";
import "@/assets/globals.css";

followSystemTheme();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
