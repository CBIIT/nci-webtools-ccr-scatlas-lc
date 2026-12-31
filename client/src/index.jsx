import React from "react";
import { createRoot } from "react-dom/client";
import { HashRouter as Router } from "react-router-dom";
import App from "./app";

// App scrolls to the top on every route change. With createRoot that scroll
// runs inside the popstate event, so the browser's own restoration would win
// on Back/Forward; turn it off so every route change ends at the top
window.history.scrollRestoration = "manual";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Router>
      <App />
    </Router>
  </React.StrictMode>,
);
