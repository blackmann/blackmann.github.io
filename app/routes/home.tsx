import { home } from "~/lib/chapters";
import { SITE_TITLE } from "~/lib/site";

// "/" is the home page, the first page of the stream.
export const meta = () => [
  { title: SITE_TITLE },
  { name: "description", content: home.description },
  { property: "og:title", content: SITE_TITLE },
  { property: "og:description", content: home.description },
  { property: "og:type", content: "website" },
];

export default function Home() {
  return null;
}
