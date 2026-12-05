import { home } from "~/lib/chapters";

// "/" is the home page, the first page of the stream.
export const meta = () => [
  { title: "newsite" },
  { name: "description", content: home.description },
  { property: "og:title", content: "newsite" },
  { property: "og:description", content: home.description },
  { property: "og:type", content: "website" },
];

export default function Home() {
  return null;
}
