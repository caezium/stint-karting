import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, useParams } from "react-router-dom";
import "./index.css";
import { HomePage } from "./pages/Home";
import { ProjectPage } from "./pages/Project";
import { ClipPage } from "./pages/Clip";
import { NotFoundPage } from "./pages/NotFound";
import { RestorePage } from "./pages/Restore";

function ProjectRoute() { const { id } = useParams(); return <ProjectPage key={id} />; }
function ClipRoute() { const { id } = useParams(); return <ClipPage key={id} />; }

const root = document.getElementById("root")!;
createRoot(root).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/p/:id" element={<ProjectRoute />} />
        <Route path="/c/:id" element={<ClipRoute />} />
        <Route path="/restore/:id" element={<RestorePage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>,
);
