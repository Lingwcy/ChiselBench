import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ChiselBench Studio — 3D Architectural Reasoning & Spatial Debugging Benchmark",
  description:
    "Local Material Design 3 workbench for running ChiselBench v1.0, inspecting 3D architectural reports, and exploring Leaderboard & Pareto Graphboard.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
