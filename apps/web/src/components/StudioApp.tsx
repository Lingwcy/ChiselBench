"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { BenchmarkJob, DatasetOverview, RunListItem } from "@/lib/types";
import { GraphboardView } from "./GraphboardView";
import { HeroBanner } from "./HeroBanner";
import { JobLogsSheet } from "./JobLogsSheet";
import { LeaderboardView } from "./LeaderboardView";
import { Snackbar } from "./md3";
import { RunBenchmarkDialog } from "./RunBenchmarkDialog";
import { RunInspectorView } from "./RunInspectorView";
import { TopNav, type ActiveTab } from "./TopNav";

export function StudioApp(props: {
  readonly initialDataset: DatasetOverview;
  readonly initialRuns: readonly RunListItem[];
}) {
  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");
  const [dataset, setDataset] = useState<DatasetOverview>(props.initialDataset);
  const [runs, setRuns] = useState<readonly RunListItem[]>(props.initialRuns);
  const [jobs, setJobs] = useState<readonly BenchmarkJob[]>([]);

  const initialModelRun = props.initialRuns.find((r) => !r.isBaseline) ?? props.initialRuns[0];
  const [selectedRunId, setSelectedRunId] = useState<string>(initialModelRun?.runId ?? "");

  const [runDialogOpen, setRunDialogOpen] = useState(false);
  const [logsSheetOpen, setLogsSheetOpen] = useState(false);
  const [snackMsg, setSnackMsg] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setSnackMsg(msg);
  }, []);

  useEffect(() => {
    if (!snackMsg) return;
    const t = setTimeout(() => setSnackMsg(null), 2600);
    return () => clearTimeout(t);
  }, [snackMsg]);

  const refreshOverview = useCallback(async () => {
    try {
      const res = await fetch("/api/overview", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        dataset: DatasetOverview;
        runs: RunListItem[];
        jobs: BenchmarkJob[];
      };
      setDataset(data.dataset);
      setRuns(data.runs);
      setJobs(data.jobs);
      if (!selectedRunId) {
        const firstModel = data.runs.find((r) => !r.isBaseline) ?? data.runs[0];
        if (firstModel) setSelectedRunId(firstModel.runId);
      }
    } catch {
      // ignore transient poll error
    }
  }, [selectedRunId]);

  const runningCount = jobs.filter((j) => j.status === "running").length;

  useEffect(() => {
    if (runningCount === 0) return;
    const timer = setInterval(() => {
      void refreshOverview();
    }, 1500);
    return () => clearInterval(timer);
  }, [runningCount, refreshOverview]);

  const handleQuickValidate = async () => {
    const res = await fetch("/api/execute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "validate" }),
    });
    if (res.ok) {
      const data = (await res.json()) as { job: BenchmarkJob };
      setJobs((prev) => [data.job, ...prev]);
      setLogsSheetOpen(true);
      notify("已启动数据集校验");
    }
  };

  const handleInspectRun = (runId: string) => {
    setSelectedRunId(runId);
    setActiveTab("inspector");
  };

  const modelRuns = useMemo(() => runs.filter((r) => !r.isBaseline), [runs]);
  const bestModel = modelRuns[0];

  return (
    <>
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        runningCount={runningCount}
        onOpenRunDialog={() => setRunDialogOpen(true)}
        onOpenLogsSheet={() => setLogsSheetOpen(true)}
      />

      <main className="page-shell">
        {activeTab === "overview" && (
          <>
            <HeroBanner
              onStartRun={() => setRunDialogOpen(true)}
              onOpenGraphboard={() => setActiveTab("graphboard")}
            />

            <div className="stat-strip tabular">
              <div className="stat-item">
                <span className="stat-num">{dataset.totalTasks}</span>
                <span className="stat-label">
                  Tasks（{dataset.splits.dev ?? 16} dev / {dataset.splits.test ?? 16} test）
                </span>
              </div>
              <span className="stat-dot" aria-hidden="true" />
              <div className="stat-item">
                <span className="stat-num">{modelRuns.length}</span>
                <span className="stat-label">已测模型</span>
              </div>
              {bestModel && (
                <>
                  <span className="stat-dot" aria-hidden="true" />
                  <div className="stat-item">
                    <span className="stat-num">{bestModel.summary.label}</span>
                    <span className="stat-label">
                      Pass {bestModel.summary.overall.strictPassRate}% · Composite{" "}
                      {bestModel.summary.overall.meanComposite}
                    </span>
                  </div>
                </>
              )}
            </div>

            <LeaderboardView
              runs={runs}
              compact
              onRefresh={refreshOverview}
              onInspectRun={handleInspectRun}
              onOpenRunDialog={() => setRunDialogOpen(true)}
              onNotify={notify}
            />
          </>
        )}

        {activeTab === "leaderboard" && (
          <LeaderboardView
            runs={runs}
            onRefresh={refreshOverview}
            onInspectRun={handleInspectRun}
            onOpenRunDialog={() => setRunDialogOpen(true)}
            onNotify={notify}
          />
        )}

        {activeTab === "graphboard" && (
          <GraphboardView
            runs={runs}
            onInspectRun={handleInspectRun}
            onOpenRunDialog={() => setRunDialogOpen(true)}
          />
        )}

        {activeTab === "inspector" && (
          <RunInspectorView
            runs={modelRuns.length > 0 ? modelRuns : runs}
            selectedRunId={selectedRunId}
            onSelectRunId={setSelectedRunId}
          />
        )}
      </main>

      <RunBenchmarkDialog
        open={runDialogOpen}
        onClose={() => setRunDialogOpen(false)}
        onJobStarted={(job) => {
          setJobs((prev) => [job, ...prev]);
          setLogsSheetOpen(true);
        }}
        onNotify={notify}
      />

      <JobLogsSheet
        open={logsSheetOpen}
        onClose={() => setLogsSheetOpen(false)}
        jobs={jobs}
        onQuickValidate={handleQuickValidate}
        onOpenRun={handleInspectRun}
      />

      <Snackbar message={snackMsg} />
    </>
  );
}
