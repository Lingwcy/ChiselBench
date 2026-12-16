import { NextResponse } from "next/server";
import { launchBenchmarkJob, listJobs, type LaunchJobRequest } from "@/lib/job-manager";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ jobs: listJobs() });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as LaunchJobRequest;
    const job = launchBenchmarkJob(body);
    return NextResponse.json({ job }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}
