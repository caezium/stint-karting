import React from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider, useParams } from "react-router-dom";
import "./index.css";
import { HomePage } from "./pages/Home";
import { ProjectPage } from "./pages/Project";
import { ClipPage } from "./pages/Clip";
import { NotFoundPage } from "./pages/NotFound";
import { RestorePage } from "./pages/Restore";
import { SessionsPage } from "./pages/Sessions";

function ProjectRoute() { const { id } = useParams(); return <ProjectPage key={id} />; }
function ClipRoute() { const { id } = useParams(); return <ClipPage key={id} />; }
function SessionsRoute() { const { id } = useParams(); return <SessionsPage key={id} />; }

const router = createBrowserRouter([
  { path: "/", element: <HomePage /> },
  { path: "/p/:id", element: <ProjectRoute /> },
  { path: "/p/:id/sessions", element: <SessionsRoute /> },
  { path: "/c/:id", element: <ClipRoute /> },
  { path: "/restore/:id", element: <RestorePage /> },
  { path: "*", element: <NotFoundPage /> },
]);

const root = document.getElementById("root")!;
createRoot(root).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
);
