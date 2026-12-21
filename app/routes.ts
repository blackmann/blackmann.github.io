import {
  type RouteConfig,
  index,
  layout,
  route,
} from "@react-router/dev/routes";

// Dev-only tools, left out of builds.
const devRoutes =
  process.env.NODE_ENV === "production"
    ? []
    : [route("_voice", "routes/voice.tsx"), route("_og", "routes/og.tsx")];

export default [
  ...devRoutes,
  // The reader lives in a layout so it stays mounted while the URL moves between
  // "/" and "/:slug" as you scroll. The child routes only supply <title>/meta.
  layout("routes/reader.tsx", [
    index("routes/home.tsx"),
    route(":slug", "routes/chapter.tsx"),
  ]),
] satisfies RouteConfig;
