import { rm } from "node:fs/promises";
// Generated output only. User recordings and databases are never build artifacts.
for (const dir of ["server/dist", "web/dist", "shared/dist"]) await rm(new URL(`../${dir}`, import.meta.url), { recursive: true, force: true });
