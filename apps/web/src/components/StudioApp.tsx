"use client";

import { useCallback, useEffect, useState } from "react";
import type { BenchmarkJob, DatasetOverview, RunListItem } from "@/lib/types";
import { GraphboardView } from "./GraphboardView";
import { GuidedRunner } from "./GuidedRunner";
import { HeroBanner } from "./HeroBanner";
import { LeaderboardView } from "./LeaderboardView";
import { RunInspectorView } from "./RunInspectorView";
import { TopNav, type ActiveTab } from "./TopNav";

export function StudioApp(props: {
  readonly initialDataset: DatasetOverview;
  readonly initialRuns: readonly RunListItem[];
}) {
  const [activeTab, setActiveTab] = useState<ActiveTab>("guide");
  const [dataset, setDataset] = useState<DatasetOverview>(props.initialDataset);
  const [runs, setRuns] = useState<readonly RunListItem[]>(props.initialRuns);
  const [jobs, setJobs] = useState<readonly BenchmarkJob[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string>(props.initialRuns[0]?.runId ?? "");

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
      if (!selectedRunId && data.runs[0]) {
        setSelectedRunId(data.runs[0].runId);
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
    setActiveTab("guide");
    const res = await fetch("/api/execute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "validate" }),
    });
    if (res.ok) {
      const data = (await res.json()) as { job: BenchmarkJob };
      setJobs((prev) => [data.job, ...prev]);
    }
  };

  const handleInspectRun = (runId: string) => {
    setSelectedRunId(runId);
    setActiveTab("inspector");
  };

  const bestModel = runs.find((r) => !r.isBaseline) ?? runs[0];

  return (
    <>
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        runningCount={runningCount}
        onQuickValidate={handleQuickValidate}
      />

      <main className="page-shell">
        {activeTab === "guide" && (
          <>
            <HeroBanner
              dataset={dataset}
              runCount={runs.length}
              onStartGuide={() => {
                document
                  .getElementById("guided-runner-anchor")
                  ?.scrollIntoView({ behavior: "smooth" });
              }}
              onOpenGraphboard={() => setActiveTab("graphboard")}
            />

            <div className="kpi-grid">
              <div className="m3-card-tonal">
                <div className="kpi-label">验证任务规模</div>
                <div className="kpi-value tabular">{dataset.totalTasks} Tasks</div>
                <div className="kpi-sub">
                  {dataset.splits.dev ?? 16} dev + {dataset.splits.test ?? 16} test · 4 大赛道均衡
                </div>
              </div>
              <div className="m3-card-tonal">
                <div className="kpi-label">本地评测记录</div>
                <div className="kpi-value tabular">{runs.length} Runs</div>
                <div className="kpi-sub">支持跨模型 Leaderboard 与 McNemar 显著性检验</div>
              </div>
              <div className="m3-card-tonal">
                <div className="kpi-label">当前领先模型</div>
                <div className="kpi-value" style={{ fontSize: 22 }}>
                  {bestModel ? bestModel.summary.label : "待运行"}
                </div>
                <div className="kpi-sub tabular">
                  {bestModel
                    ? `Strict Pass ${bestModel.summary.overall.strictPassRate}% · Composite ${bestModel.summary.overall.meanComposite}`
                    : "运行首个评测后展示"}
                </div>
              </div>
              <div className="m3-card-tonal">
                <div className="kpi-label">防刷分与美学门禁</div>
                <div className="kpi-value">AGS + VLM</div>
                <div className="kpi-sub">几何精致度硬门禁 + 四视图 VLM 分层有效性打分</div>
              </div>
            </div>

            <div id="guided-runner-anchor">
              <GuidedRunner
                jobs={jobs}
                onJobStarted={(job) => setJobs((prev) => [job, ...prev])}
                onOpenRun={handleInspectRun}
              />
            </div>
          </>
        )}

        {activeTab === "leaderboard" && (
          <LeaderboardView
            runs={runs}
            onRefresh={refreshOverview}
            onInspectRun={handleInspectRun}
          />
        )}

        {activeTab === "graphboard" && (
          <GraphboardView runs={runs} onInspectRun={handleInspectRun} />
        )}

        {activeTab === "inspector" && (
          <RunInspectorView
            runs={runs}
            selectedRunId={selectedRunId}
            onSelectRunId={setSelectedRunId}
          />
        )}
      </main>
    </>
  );
}
