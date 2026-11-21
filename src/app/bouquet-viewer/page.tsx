import { BouquetViewer } from "@/components/garden/flowers/BouquetViewer";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Bouquet 3D Viewer | mi-amor",
  description: "Standalone high-fidelity 3D showcase viewer for exported bouquet compositions",
};

export default function BouquetViewerPage() {
  return <BouquetViewer />;
}
