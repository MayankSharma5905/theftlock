import { resolve } from "node:path";
import express, { type Express } from "express";

/** Serves the built portal from `dir`. Mount after the API routes. */
export function servePortal(app: Express, dir: string) {
  const root = resolve(dir);
  // Vite puts a content hash in these names, so they never change.
  app.use("/assets", express.static(`${root}/assets`, { immutable: true, maxAge: "1y" }));
  app.use(express.static(root, { setHeaders: (res) => res.setHeader("Cache-Control", "no-cache") }));

  // Portal pages such as /devices/123 exist only in the browser: answer them with index.html.
  // The API and missing files (anything with an extension) still get a 404.
  app.get(/^\/(?!api(?:\/|$))[^.]*$/, (_req, res) => {
    res.sendFile(`${root}/index.html`, { headers: { "Cache-Control": "no-cache" } });
  });
}
