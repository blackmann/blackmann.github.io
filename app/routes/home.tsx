import { chapters } from "~/lib/chapters";
import { chapterMeta } from "./chapter";

// "/" shows the newest page.
export const meta = () => chapterMeta(chapters[0]);

export default function Home() {
  return null;
}
