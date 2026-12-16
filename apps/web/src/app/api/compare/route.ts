import { NextResponse } from "next/server";
import { compareTwoRuns } from "@/lib/runs-loader";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const runA = url.searchParams.get("runA");
  const runB = url.searchParams.get("runB");
  if (!runA || !runB) {
    return NextResponse.json(
      { error: "Both runA and runB query parameters are required." },
      { status: 400 },
    );
  }
  const result = compareTwoRuns(runA, runB);
  if (!result) {
    return NextResponse.json({ error: "One or both runs were not found." }, { status: 404 });
  }
  return NextResponse.json(result);
}
