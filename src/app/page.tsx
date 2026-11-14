import { Suspense } from "react";
import MiAmorApp from "@/components/MiAmorApp";

export default function Home(props: {
  searchParams: Promise<{ scene?: string; modal?: string }>;
}) {
  return (
    <Suspense fallback={null}>
      <HomeContent searchParams={props.searchParams} />
    </Suspense>
  );
}

async function HomeContent({
  searchParams,
}: {
  searchParams: Promise<{ scene?: string; modal?: string }>;
}) {
  const params = await searchParams;
  return (
    <MiAmorApp
      initialScene={
        params?.scene === "call"
          ? "call"
          : params?.scene === "garden"
            ? "garden"
            : "landing"
      }
      initialModalOpen={params?.modal === "1" || params?.modal === "true"}
    />
  );
}
