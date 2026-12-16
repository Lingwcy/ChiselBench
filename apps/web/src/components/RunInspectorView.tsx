"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, GitCompare } from "lucide-react";
import type { CompareResult, EvaluationRecord, RunDetail, RunListItem } from "@/lib/types";
import { Button, Dialog, IconButton, SegmentedButton, SelectMenu } from "./md3";

export function RunInspectorView(props: {
  readonly runs: readonly RunListItem[];
  readonly selectedRunId: string;
  readonly onSelectRunId: (runId: string) => void;
}) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [trackFilter, setTrackFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "pass" | "fail">("all");

  // MD3 Dialog states
  const [inspectedTask, setInspectedTask] = useState<EvaluationRecord | null>(null);
  const [artMode, setArtMode] = useState<"svg" | "png">("svg");
  const [compareOpen, setCompareOpen] = useState(false);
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
        if (!cancelled) setDetail(data);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [props.selectedRunId]);

  useEffect(() => {
    if (!compareOpen || !props.selectedRunId || !compareB || compareB === props.selectedRunId) {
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
  }, [compareOpen, props.selectedRunId, compareB]);

  const filteredEvals = useMemo(() => {
    if (!detail) return [];
    return detail.evaluations.filter((ev) => {
      if (trackFilter !== "all" && ev.track !== trackFilter) return false;
      if (statusFilter === "pass" && !ev.strictPass) return false;
      if (statusFilter === "fail" && ev.strictPass) return false;
      return true;
    });
  }, [detail, trackFilter, statusFilter]);

  const activeArtTaskKey = inspectedTask
    ? inspectedTask.sample_id && inspectedTask.sample_id > 0
      ? `${inspectedTask.instance_id}__s${inspectedTask.sample_id}`
      : inspectedTask.instance_id
    : "";

  const otherRuns = props.runs.filter((r) => r.runId !== props.selectedRunId);

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      {/* Clean Top Toolbar */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h2 style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.02em" }}>报告</h2>
          <SelectMenu
            value={props.selectedRunId}
            onChange={props.onSelectRunId}
            options={props.runs.map((r) => ({
              value: r.runId,
              label: r.summary.label,
              hint: `${r.runId} · Pass ${r.summary.overall.strictPassRate}%`,
            }))}
          />
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <SelectMenu
            value={trackFilter}
            onChange={setTrackFilter}
            align="right"
            options={[
              { value: "all", label: "全部赛道" },
              { value: "arch_gen", label: "arch_gen" },
              { value: "spatial_repair", label: "spatial_repair" },
              { value: "modular_edit", label: "modular_edit" },
              { value: "organic_sculpt", label: "organic_sculpt" },
            ]}
          />

          <SegmentedButton
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: "all", label: "全部" },
              { value: "pass", label: "PASS" },
              { value: "fail", label: "FAIL" },
            ]}
          />

          {otherRuns.length > 0 && (
            <Button
              variant="tonal"
              size="sm"
              onClick={() => {
                if (!compareB && otherRuns[0]) setCompareB(otherRuns[0].runId);
                setCompareOpen(true);
              }}
            >
              <GitCompare size={14} />
              A/B 对比
            </Button>
          )}
        </div>
      </div>

      {/* Quiet Summary & Failure Pills Strip */}
      {detail && (
        <div
          className="tonal-surface"
          style={{
            padding: "16px 22px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", gap: 22 }} className="tabular">
            <span>
              <strong style={{ fontSize: 18 }}>{detail.run.summary.overall.strictPassRate}%</strong>{" "}
              <span style={{ fontSize: 12.5, color: "var(--md-on-surface-variant)" }}>Strict Pass</span>
            </span>
            <span>
              <strong style={{ fontSize: 18 }}>{detail.run.summary.overall.meanComposite}</strong>{" "}
              <span style={{ fontSize: 12.5, color: "var(--md-on-surface-variant)" }}>Composite</span>
            </span>
            <span>
              <strong style={{ fontSize: 18 }}>{detail.run.summary.overall.meanAgs ?? "—"}</strong>{" "}
              <span style={{ fontSize: 12.5, color: "var(--md-on-surface-variant)" }}>AGS</span>
            </span>
          </div>

          {Object.keys(detail.run.summary.failureTaxonomy).length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {Object.entries(detail.run.summary.failureTaxonomy)
                .sort((a, b) => b[1] - a[1])
                .slice(0, 5)
                .map(([tag, count]) => (
                  <span key={tag} className="pill pill-fail">
                    {tag} · {count}
                  </span>
                ))}
            </div>
          )}
        </div>
      )}

      {/* Per-Task Table */}
      {loading || !detail ? (
        <div
          className="tonal-surface"
          style={{ textAlign: "center", padding: "52px 20px", color: "var(--md-on-surface-variant)" }}
        >
          {loading ? "读取评测明细中..." : "请选择一条评测记录"}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="m3-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Track</th>
                <th>Status</th>
                <th className="num-col">Voxels</th>
                <th className="num-col">TSI</th>
                <th className="num-col">FCS</th>
                <th className="num-col">AGS</th>
                <th className="num-col">Composite</th>
                <th style={{ width: 44 }}></th>
              </tr>
            </thead>
            <tbody>
              {filteredEvals.map((ev) => (
                <tr
                  key={`${ev.instance_id}#${ev.sample_id ?? 0}`}
                  style={{ cursor: "pointer" }}
                  onClick={() => {
                    setArtMode(ev.artifacts?.svg ? "svg" : "png");
                    setInspectedTask(ev);
                  }}
                >
                  <td>
                    <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                      <span style={{ fontWeight: 500 }}>{ev.title}</span>
                      <span
                        style={{
                          fontSize: 12,
                          fontFamily: "var(--font-mono)",
                          color: "var(--md-on-surface-muted)",
                        }}
                      >
                        {ev.instance_id}
                      </span>
                    </div>
                  </td>
                  <td>
                    <span className="pill pill-neutral">{ev.track}</span>
                  </td>
                  <td>
                    <span className={`pill ${ev.strictPass ? "pill-pass" : "pill-fail"}`}>
                      {ev.strictPass ? "PASS" : "FAIL"}
                    </span>
                  </td>
                  <td className="num-col">{ev.voxelCount}</td>
                  <td className="num-col">{ev.tsiScore}</td>
                  <td className="num-col">{ev.fcsScore}</td>
                  <td className="num-col">{ev.agsScore ?? "—"}</td>
                  <td className="num-col">
                    <strong>{ev.compositeScore}</strong>
                  </td>
                  <td className="num-col">
                    <IconButton label="查看蓝图与约束">
                      <ArrowUpRight size={16} />
                    </IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* MD3 Dialog: Task Blueprint & Constraint Checks */}
      <Dialog
        open={Boolean(inspectedTask)}
        onClose={() => setInspectedTask(null)}
        title={inspectedTask?.title ?? ""}
        subtitle={
          inspectedTask
            ? `${inspectedTask.instance_id} · ${inspectedTask.voxelCount} voxels · Composite ${inspectedTask.compositeScore}`
            : undefined
        }
        maxWidth={920}
        headerExtra={
          inspectedTask && (
            <span className={`pill ${inspectedTask.strictPass ? "pill-pass" : "pill-fail"}`}>
              {inspectedTask.strictPass ? "PASS" : "FAIL"}
            </span>
          )
        }
      >
        {inspectedTask && detail && (
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            {(inspectedTask.artifacts?.svg || inspectedTask.artifacts?.png) && (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {inspectedTask.artifacts?.svg && inspectedTask.artifacts?.png && (
                  <div>
                    <SegmentedButton
                      value={artMode}
                      onChange={setArtMode}
                      options={[
                        { value: "svg", label: "四视图蓝图 (SVG)" },
                        { value: "png", label: "多视图预览 (PNG)" },
                      ]}
                    />
                  </div>
                )}
                <div
                  style={{
                    borderRadius: 18,
                    overflow: "hidden",
                    background: "#0f172a",
                  }}
                >
                  <img
                    src={`/api/runs/${encodeURIComponent(detail.run.runId)}/artifact/${encodeURIComponent(activeArtTaskKey)}/${artMode === "svg" && inspectedTask.artifacts?.svg ? "blueprint.svg" : "preview.png"}`}
                    alt={`${inspectedTask.instance_id} preview`}
                    style={{ width: "100%", height: "auto", display: "block" }}
                  />
                </div>
              </div>
            )}

            <div className="tonal-surface" style={{ padding: 18 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>
                约束检查（{inspectedTask.constraintChecks.length} 项）
              </div>
              {inspectedTask.constraintChecks.length === 0 ? (
                <p style={{ fontSize: 13, color: "var(--md-on-surface-variant)" }}>
                  {inspectedTask.executionError || "无附加约束项"}
                </p>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 8 }}>
                  {inspectedTask.constraintChecks.map((chk, idx) => (
                    <div
                      key={`${chk.name}-${idx}`}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                        fontSize: 12.5,
                        padding: "8px 12px",
                        borderRadius: 12,
                        background: "var(--md-surface)",
                      }}
                    >
                      <span style={{ fontFamily: "var(--font-mono)", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {chk.name}
                      </span>
                      <span className={`pill ${chk.passed ? "pill-pass" : "pill-fail"}`}>
                        {String(chk.actual)} / {String(chk.expected)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Dialog>

      {/* MD3 Dialog: Paired A/B McNemar Comparison */}
      <Dialog
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        title="成对 A/B 显著性对比"
        subtitle="基于共同题目的 Exact McNemar 检验"
        maxWidth={560}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div className="md3-field">
            <span className="md3-field-label">对比目标（Run B）</span>
            <SelectMenu
              variant="field"
              value={compareB}
              onChange={setCompareB}
              options={otherRuns.map((r) => ({
                value: r.runId,
                label: r.summary.label,
                hint: `${r.runId} · Pass ${r.summary.overall.strictPassRate}%`,
              }))}
            />
          </div>

          {compareResult && (
            <div
              className="tonal-surface"
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 16,
                padding: 20,
              }}
            >
              <div>
                <div style={{ fontSize: 12, color: "var(--md-on-surface-variant)" }}>共同题目</div>
                <div style={{ fontSize: 22, fontWeight: 600 }} className="tabular">
                  {compareResult.sharedTasks}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 12, color: "var(--md-on-surface-variant)" }}>Exact McNemar p</div>
                <div style={{ fontSize: 22, fontWeight: 600 }} className="tabular">
                  {compareResult.mcnemarPValue}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 12, color: "var(--md-on-surface-variant)" }}>Δ Strict Pass (B − A)</div>
                <div
                  style={{
                    fontSize: 22,
                    fontWeight: 600,
                    color: compareResult.deltaPassRate >= 0 ? "var(--md-accent-green)" : "var(--md-accent-red)",
                  }}
                  className="tabular"
                >
                  {compareResult.deltaPassRate >= 0 ? "+" : ""}
                  {compareResult.deltaPassRate}%
                </div>
              </div>
              <div>
                <div style={{ fontSize: 12, color: "var(--md-on-surface-variant)" }}>Gained / Regressed</div>
                <div style={{ fontSize: 22, fontWeight: 600 }} className="tabular">
                  +{compareResult.gained.length} / −{compareResult.regressed.length}
                </div>
              </div>
            </div>
          )}
        </div>
      </Dialog>
    </section>
  );
}
