import { useParams } from "react-router";
import { Reader } from "~/components/reader";
import { indexOfSlug } from "~/lib/chapters";

export default function ReaderLayout() {
  const { slug } = useParams();
  const index = indexOfSlug(slug);

  if (index === -1) {
    return (
      <main className="column py-32">
        <h1 className="text-2xl font-semibold">Page not found</h1>
        <p className="mt-4">
          <a className="underline" href="/">
            Go to the latest page
          </a>
        </p>
      </main>
    );
  }

  return <Reader routeIndex={index} />;
}
