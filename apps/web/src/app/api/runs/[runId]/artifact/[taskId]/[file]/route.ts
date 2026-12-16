import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getBenchPaths } from "@/lib/bench-paths";

export const dynamic = "force-dynamic";

const ALLOWED_FILES: Record<string, string> = {
  "blueprint.svg": "image/svg+xml; charset=utf-8",
  "preview.png": "image/png",
  "slice_y1.txt": "text/plain; charset=utf-8",
  "final.schem": "application/octet-stream",
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ runId: string; taskId: string; file: string }> },
) {
  const { runId, taskId, file } = await context.params;
  const contentType = ALLOWED_FILES[file];
  if (!contentType) {
    return NextResponse.json({ error: "Unsupported artifact file." }, { status: 400 });
  }

  const safeRun = path.basename(runId);
  const safeTask = path.basename(taskId);
  const { runsDir } = getBenchPaths();
  const target = path.join(runsDir, safeRun, "artifacts", safeTask, file);
  if (!fs.existsSync(target)) {
    return NextResponse.json({ error: "Artifact not found." }, { status: 404 });
  }

  const bytes = fs.readFileSync(target);
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
    },
  });
}
