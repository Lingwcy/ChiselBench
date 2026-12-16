import { NextResponse } from "next/server";
import { listJobs } from "@/lib/job-manager";
import { listRuns, loadDatasetOverview } from "@/lib/runs-loader";

export const dynamic = "force-dynamic";

export async function GET() {
  const dataset = loadDatasetOverview();
  const runs = listRuns();
  const jobs = listJobs();
  return NextResponse.json({ dataset, runs, jobs });
}
