"use client";

import { useEffect, useMemo, useState } from "react";
import { Eye, GitCompare, Image as ImageIcon, Layers } from "lucide-react";
import type { CompareResult, EvaluationRecord, RunDetail, RunListItem } from "@/lib/types";

export function RunInspectorView(props: {
  readonly runs: readonly RunListItem[];
  readonly selectedRunId: string;
  readonly onSelectRunId: (runId: string) => void;
}) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [trackFilter, setTrackFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "pass" | "fail">("all");
  const [activeTask, setActiveTask] = useState<EvaluationRecord | null>(null);
  const [artMode, setArtMode] = useState<"svg" | "png">("svg");

  // Paired A/B comparison state
  const [compareB, setCompareB] = useState<string>("");
  const [compareResult, setCompareResult] = useState<CompareResult | null>(null);

  useEffect(() => {
    if (!props.selectedRunId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/runs/${encodeURIComponent(props.selectedRunId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: RunDetail | null) => {
        if (!cancelled) {
          setDetail(data);
          setActiveTask(data?.evaluations.find((e) => e.artifacts?.svg || e.artifacts?.png) ?? data?.evaluations[0] ?? null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [props.selectedRunId]);

  useEffect(() => {
    if (!props.selectedRunId || !compareB || compareB === props.selectedRunId) {
      setCompareResult(null);
      return;
    }
    let cancelled = false;
    fetch(
      `/api/compare?runA=${encodeURIComponent(props.selectedRunId)}&runB=${encodeURIComponent(compareB)}`,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: CompareResult | null) => {
        if (!cancelled) setCompareResult(data);
      });
    return () => {
      cancelled = true;
    };
  }, [props.selectedRunId, compareB]);

  const filteredEvals = useMemo(() => {
    if (!detail) return [];
    return detail.evaluations.filter((ev) => {
      if (trackFilter !== "all" && ev.track !== trackFilter) return false;
      if (statusFilter === "pass" && !ev.strictPass) return false;
      if (statusFilter === "fail" && ev.strictPass) return false;
      return true;
    });
  }, [detail, trackFilter, statusFilter]);

  const activeArtTaskKey = activeTask
    ? activeTask.sample_id && activeTask.sample_id > 0
      ? `${activeTask.instance_id}__s${activeTask.sample_id}`
      : activeTask.instance_id
    : "";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Run Selector & Paired A/B Bar */}
      <div className="m3-card">
        <div className="form-grid">
          <div className="field-group">
            <label className="field-label">当前查看的评测记录（Run A）</label>
            <select
              className="m3-select"
              value={props.selectedRunId}
              onChange={(e) => props.onSelectRunId(e.target.value)}
            >
              {props.runs.map((r) => (
                <option key={r.runId} value={r.runId}>
                  {r.summary.label} ({r.runId}) — Strict Pass {r.summary.overall.strictPassRate}%
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <label className="field-label" style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <GitCompare size={13} /> 成对 A/B 对比（选择 Run B 计算精确 McNemar p-value）
            </label>
            <select
              className="m3-select"
              value={compareB}
              onChange={(e) => setCompareB(e.target.value)}
            >
              <option value="">不开启对比</option>
              {props.runs
                .filter((r) => r.runId !== props.selectedRunId)
                .map((r) => (
                  <option key={r.runId} value={r.runId}>
                    {r.summary.label} ({r.runId})
                  </option>
                ))}
            </select>
          </div>
        </div>

        {compareResult && (
          <div
            className="m3-card-tonal"
            style={{
              marginTop: 16,
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
              gap: 12,
            }}
          >
            <div>
              <div className="kpi-label">共同题目数</div>
              <div style={{ fontSize: 20, fontWeight: 600 }} className="tabular">
                {compareResult.sharedTasks}
              </div>
            </div>
            <div>
              <div className="kpi-label">Δ Strict Pass (B − A)</div>
              <div
                style={{
                  fontSize: 20,
                  fontWeight: 600,
                  color: compareResult.deltaPassRate >= 0 ? "#188038" : "#d93025",
                }}
                className="tabular"
              >
                {compareResult.deltaPassRate >= 0 ? "+" : ""}
                {compareResult.deltaPassRate}%
              </div>
            </div>
            <div>
              <div className="kpi-label">Δ Composite</div>
              <div style={{ fontSize: 20, fontWeight: 600 }} className="tabular">
                {compareResult.deltaComposite >= 0 ? "+" : ""}
                {compareResult.deltaComposite}
              </div>
            </div>
            <div>
              <div className="kpi-label">Gained / Regressed</div>
              <div style={{ fontSize: 20, fontWeight: 600 }} className="tabular">
                +{compareResult.gained.length} / −{compareResult.regressed.length}
              </div>
            </div>
            <div>
              <div className="kpi-label">Exact McNemar p</div>
              <div style={{ fontSize: 20, fontWeight: 600 }} className="tabular">
                {compareResult.mcnemarPValue}
              </div>
            </div>
          </div>
        )}
      </div>

      {loading || !detail ? (
        <div className="m3-card" style={{ textAlign: "center", padding: 40, color: "var(--md-on-surface-variant)" }}>
          {loading ? "正在读取本地评测明细..." : "请选择一条评测记录查看详情。"}
        </div>
      ) : (
        <>
          {/* Failure Taxonomy */}
          {Object.keys(detail.run.summary.failureTaxonomy).length > 0 && (
            <div className="m3-card">
              <div className="kpi-label" style={{ marginBottom: 10 }}>
                失败原因归因分布（Failure Taxonomy）
              </div>
              <div className="chip-row">
                {Object.entries(detail.run.summary.failureTaxonomy)
                  .sort((a, b) => b[1] - a[1])
                  .map(([tag, count]) => (
                    <span key={tag} className="status-badge status-fail">
                      {tag}: {count}
                    </span>
                  ))}
              </div>
            </div>
          )}

          {/* Selected Task Visual Blueprint & Constraint Inspector */}
          {activeTask && (
            <div className="m3-card">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 10,
                  marginBottom: 14,
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <h3 style={{ fontSize: 17, fontWeight: 600 }}>{activeTask.title}</h3>
                    <span
                      className={`status-badge ${activeTask.strictPass ? "status-pass" : "status-fail"}`}
                    >
                      {activeTask.strictPass ? "PASS" : "FAIL"}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: 12.5,
                      color: "var(--md-on-surface-variant)",
                      fontFamily: "var(--font-mono)",
                      marginTop: 2,
                    }}
                  >
                    {activeTask.instance_id} · {activeTask.track} · {activeTask.voxelCount} voxels ·
                    TSI {activeTask.tsiScore} · FCS {activeTask.fcsScore} · AGS{" "}
                    {activeTask.agsScore ?? "—"} · Composite {activeTask.compositeScore}
                  </div>
                </div>

                {(activeTask.artifacts?.svg || activeTask.artifacts?.png) && (
                  <div className="chip-row">
                    {activeTask.artifacts?.svg && (
                      <button
                        className={`m3-chip ${artMode === "svg" ? "selected" : ""}`}
                        onClick={() => setArtMode("svg")}
                      >
                        <Layers size={13} /> 四视图矢量蓝图 (SVG)
                      </button>
                    )}
                    {activeTask.artifacts?.png && (
                      <button
                        className={`m3-chip ${artMode === "png" ? "selected" : ""}`}
                        onClick={() => setArtMode("png")}
                      >
                        <ImageIcon size={13} /> 多视图预览 (PNG)
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns:
                    activeTask.artifacts?.svg || activeTask.artifacts?.png
                      ? "minmax(0, 1.4fr) minmax(260px, 1fr)"
                      : "1fr",
                  gap: 18,
                  alignItems: "start",
                }}
              >
                {(activeTask.artifacts?.svg || activeTask.artifacts?.png) && (
                  <div
                    style={{
                      border: "1px solid var(--md-outline-variant)",
                      borderRadius: 16,
                      overflow: "hidden",
                      background: "#0f172a",
                    }}
                  >
                    <img
                      src={`/api/runs/${encodeURIComponent(detail.run.runId)}/artifact/${encodeURIComponent(activeArtTaskKey)}/${artMode === "svg" && activeTask.artifacts?.svg ? "blueprint.svg" : "preview.png"}`}
                      alt={`${activeTask.instance_id} architectural preview`}
                      style={{ width: "100%", height: "auto", display: "block" }}
                    />
                  </div>
                )}

                <div className="m3-card-tonal">
                  <div className="kpi-label" style={{ marginBottom: 10 }}>
                    约束检查明细（{activeTask.constraintChecks.length} 项）
                  </div>
                  {activeTask.constraintChecks.length === 0 ? (
                    <p style={{ fontSize: 13, color: "var(--md-on-surface-variant)" }}>
                      {activeTask.executionError || "无附加约束项"}
                    </p>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {activeTask.constraintChecks.map((chk, idx) => (
                        <div
                          key={`${chk.name}-${idx}`}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            fontSize: 12.5,
                            padding: "6px 10px",
                            borderRadius: 10,
                            background: "#ffffff",
                            border: "1px solid var(--md-outline-variant)",
                          }}
                        >
                          <span style={{ fontFamily: "var(--font-mono)" }}>{chk.name}</span>
                          <span
                            className={`status-badge ${chk.passed ? "status-pass" : "status-fail"}`}
                          >
                            {String(chk.actual)} / {String(chk.expected)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Per-task table */}
          <div className="m3-card">
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 10,
                marginBottom: 14,
              }}
            >
              <h3 style={{ fontSize: 17, fontWeight: 600 }}>
                逐题明细（{filteredEvals.length} / {detail.evaluations.length}）
              </h3>
              <div className="chip-row">
                {["all", "arch_gen", "spatial_repair", "modular_edit", "organic_sculpt"].map(
                  (tr) => (
                    <button
                      key={tr}
                      className={`m3-chip ${trackFilter === tr ? "selected" : ""}`}
                      onClick={() => setTrackFilter(tr)}
                    >
                      {tr === "all" ? "全部赛道" : tr}
                    </button>
                  ),
                )}
                {(["all", "pass", "fail"] as const).map((st) => (
                  <button
                    key={st}
                    className={`m3-chip ${statusFilter === st ? "selected" : ""}`}
                    onClick={() => setStatusFilter(st)}
                  >
                    {st === "all" ? "全部状态" : st.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            <div className="table-wrap">
              <table className="m3-table">
                <thead>
                  <tr>
                    <th>Instance ID</th>
                    <th>Track</th>
                    <th>Status</th>
                    <th className="num-col">Voxels</th>
                    <th className="num-col">TSI</th>
                    <th className="num-col">FCS</th>
                    <th className="num-col">ELP</th>
                    <th className="num-col">AGS</th>
                    <th className="num-col">Composite</th>
                    <th>Tags</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEvals.map((ev) => (
                    <tr
                      key={`${ev.instance_id}#${ev.sample_id ?? 0}`}
                      style={{
                        background:
                          activeTask?.instance_id === ev.instance_id
                            ? "var(--md-accent-blue-soft)"
                            : undefined,
                      }}
                    >
                      <td style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }}>
                        {ev.instance_id}
                      </td>
                      <td>
                        <span className="status-badge status-neutral">{ev.track}</span>
                      </td>
                      <td>
                        <span
                          className={`status-badge ${ev.strictPass ? "status-pass" : "status-fail"}`}
                        >
                          {ev.strictPass ? "PASS" : "FAIL"}
                        </span>
                      </td>
                      <td className="num-col">{ev.voxelCount}</td>
                      <td className="num-col">{ev.tsiScore}</td>
                      <td className="num-col">{ev.fcsScore}</td>
                      <td className="num-col">{ev.elpScore ?? "—"}</td>
                      <td className="num-col">{ev.agsScore ?? "—"}</td>
                      <td className="num-col">
                        <strong>{ev.compositeScore}</strong>
                      </td>
                      <td style={{ fontSize: 12, color: "var(--md-on-surface-variant)" }}>
                        {ev.failureTags.length > 0 ? ev.failureTags.join(", ") : "OK"}
                      </td>
                      <td>
                        <button
                          className="btn-pill btn-outlined btn-sm"
                          onClick={() => setActiveTask(ev)}
                        >
                          <Eye size={13} />
                          查看
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
