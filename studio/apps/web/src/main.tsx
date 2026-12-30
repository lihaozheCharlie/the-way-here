import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@fontsource-variable/noto-sans-sc";
import App from "./App";
import { applyAppearance, readAppearance } from "./shared/appearance";
import { currentLocale } from "./shared/i18n";
import "./styles/theme-tokens.css";
import "./styles/base.css";
import "./styles/form-controls.css";
import "./styles/features.css";
import "./styles/archive-foundation.css";
import "./styles/refinements.css";
import "./styles/archive-theme.css";
import "./styles/understanding.css";
import "./styles/overview.css";
import "./styles/life-track.css";
import "./styles/relationships.css";
import "./styles/sources-redesign.css";
import "./styles/letters-redesign.css";
import "./styles/agent-conversation.css";

if (currentLocale() === "en") document.title = "The Way Here";
// 第一帧就是对的外观：等 React 挂完再改 <html>，手记会先闪一下蓝白界面。
applyAppearance(readAppearance());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);

import "./styles/desktop.css";
import "./styles/desktop-redesign.css";
import "./styles/questions-redesign.css";

import "./shared/document.css";
import "./styles/source-navigation.css";

import "./styles/book/fonts.css";
import "./styles/book/book-frame.css";
import "./styles/book/book-page.css";
import "./styles/book/book-cover.css";
import "./styles/book/book-paging.css";
import "./styles/book/book-now.css";
import "./styles/book/book-talk.css";
import "./styles/book/book-log.css";
import "./styles/book/book-know.css";
import "./styles/book/book-insight.css";
import "./styles/book/book-timeline.css";
import "./styles/book/book-letters.css";
import "./styles/book/book-overlay.css";
import "./styles/book/book-people.css";
import "./styles/book/book-read.css";
import "./styles/book/book-dream.css";
import "./styles/book/book-files.css";
import "./styles/book/book-companion.css";
import "./styles/book/book-settings.css";
import "./styles/book/book-appearance.css";
import "./styles/book/book-app.css";
import "./styles/book/book-overrides.css";
