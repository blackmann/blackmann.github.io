import { home } from "~/lib/chapters";
import { SITE_ORIGIN, SITE_TITLE } from "~/lib/site";

// "/" is the home page, the first page of the stream.
export const meta = () => [
  { title: SITE_TITLE },
  { name: "description", content: home.description },
  { property: "og:title", content: SITE_TITLE },
  { property: "og:description", content: home.description },
  { property: "og:type", content: "website" },
  { property: "og:url", content: `${SITE_ORIGIN}/` },
  { property: "og:site_name", content: SITE_TITLE },
  { name: "twitter:card", content: "summary" },
  { name: "twitter:title", content: SITE_TITLE },
  { name: "twitter:description", content: home.description },
];

export default function Home() {
  return null;
}
