import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import "./index.css";
import { HomePage } from "./pages/Home";
import { ProjectPage } from "./pages/Project";
import { ClipPage } from "./pages/Clip";
import { NotFoundPage } from "./pages/NotFound";

const root = document.getElementById("root")!;
createRoot(root).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/p/:id" element={<ProjectPage />} />
        <Route path="/c/:id" element={<ClipPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
);
