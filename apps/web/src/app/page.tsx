import { StudioApp } from "@/components/StudioApp";
import { listRuns, loadDatasetOverview } from "@/lib/runs-loader";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const dataset = loadDatasetOverview();
  const runs = listRuns();
  return <StudioApp initialDataset={dataset} initialRuns={runs} />;
}
