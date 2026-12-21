import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
} from "react-router";

import { useEffect } from "react";
import type { Route } from "./+types/root";
import "@fontsource-variable/fraunces/opsz.css";
import "@fontsource-variable/literata/opsz.css";
import "@fontsource-variable/literata/opsz-italic.css";
import "allo-font";
import "@fontsource/maple-mono/500.css";
import "@fontsource/maple-mono/500-italic.css";
import "./app.css";

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {/* Browser bar colour; keep in step with --bg in app.css. */}
        <meta
          name="theme-color"
          content="#fcfcfb"
          media="(prefers-color-scheme: light)"
        />
        <meta
          name="theme-color"
          content="#111110"
          media="(prefers-color-scheme: dark)"
        />
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <link rel="alternate" type="application/rss+xml" title="GR" href="/rss.xml" />
        <Meta />
        <Links />
        {import.meta.env.PROD && (
          <script
            src="https://observe.degreat.co.uk/api/script.js"
            data-site-id="1"
            defer
          />
        )}
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  useFavislide();
  return <Outlet />;
}

/** The favicon's shapes, shown in turn as on degreat.co.uk. */
const FAVICONS = [
  "/favicon.svg", // orange circle
  "/favicon-k.svg", // green K
  "/favicon-g.svg", // brown left half
  "/favicon-r.svg", // yellow right half
];

/** Swaps the favicon to the next shape every five seconds. */
function useFavislide() {
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>("link[rel=icon]");
    if (!link) return;
    let i = 0;
    const timer = window.setInterval(() => {
      i = (i + 1) % FAVICONS.length;
      link.href = FAVICONS[i];
    }, 5_000);
    return () => window.clearInterval(timer);
  }, []);
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let message = "Oops!";
  let details = "An unexpected error occurred.";
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "404" : "Error";
    details =
      error.status === 404
        ? "The requested page could not be found."
        : error.statusText || details;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <main className="pt-16 p-4 container mx-auto">
      <h1>{message}</h1>
      <p>{details}</p>
      {stack && (
        <pre className="w-full p-4 overflow-x-auto">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
}
