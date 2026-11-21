import { BouquetPreviewStudio } from "@/components/garden/flowers/BouquetPreviewStudio";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Bouquet Preview Studio | mi-amor",
  description: "3D Development Studio for art-directed shared bouquet arrangements",
};

export default function BouquetPreviewPage() {
  return <BouquetPreviewStudio />;
}
