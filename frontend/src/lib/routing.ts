// The SPA is served at /kamra in production and at / by the Vite dev server.
export const ROUTER_BASENAME = import.meta.env.PROD ? "/pms" : "/"

// Prefix an in-app path with the basename for a full-page navigation
// (window.location), which the router's own navigate() would otherwise add.
export function toFullPath(path: string): string {
  const base = ROUTER_BASENAME === "/" ? "" : ROUTER_BASENAME
  // "/pms", not "/pms/": the server's trailing-slash redirect turns that into "/pms/pms" (Page not found)
  if (path === "/") return base || "/"
  return base + (path.startsWith("/") ? path : "/" + path)
}
