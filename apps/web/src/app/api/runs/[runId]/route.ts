import { NextResponse } from "next/server";
import { loadRunDetail } from "@/lib/runs-loader";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ runId: string }> },
) {
  const { runId } = await context.params;
  const detail = loadRunDetail(runId);
  if (!detail) {
    return NextResponse.json({ error: `Run "${runId}" not found.` }, { status: 404 });
  }
  return NextResponse.json(detail);
}
