import { Suspense } from "react";
import MiAmorApp from "@/components/MiAmorApp";

export default function Home(props: {
  searchParams: Promise<{ scene?: string; modal?: string; room?: string; flower?: string }>;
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
  searchParams: Promise<{ scene?: string; modal?: string; room?: string; flower?: string }>;
}) {
  const params = await searchParams;
  const flower =
    params?.flower === "rose" ||
    params?.flower === "daisy" ||
    params?.flower === "tulip"
      ? params.flower
      : "lily";

  return (
    <MiAmorApp
      initialScene={
        params?.scene === "call"
          ? "call"
          : params?.scene === "garden"
            ? "garden"
            : params?.scene === "selection"
              ? "selection"
              : "landing"
      }
      initialModalOpen={params?.modal === "1" || params?.modal === "true"}
      initialRoomId={params?.room}
      initialFlower={flower}
    />
  );
}
