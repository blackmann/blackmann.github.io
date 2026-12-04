import {
  type RouteConfig,
  index,
  layout,
  route,
} from "@react-router/dev/routes";

// The reader lives in a layout so it stays mounted while the URL moves between
// "/" and "/:slug" as you scroll. The child routes only supply <title>/meta.
export default [
  layout("routes/reader.tsx", [
    index("routes/home.tsx"),
    route(":slug", "routes/chapter.tsx"),
  ]),
] satisfies RouteConfig;
