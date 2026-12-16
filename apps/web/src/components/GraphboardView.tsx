"use client";

import { useMemo, useState } from "react";
import { Play, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import type { RunListItem, TrackName } from "@/lib/types";
import { Button, IconButton, SegmentedButton, SelectMenu } from "./md3";

type MetricKey = "fcs" | "ags" | "elp" | "tsi" | "strictPass" | "composite" | "cost";

interface MetricDef {
  readonly key: MetricKey;
  readonly shortLabel: string;
  readonly axisLabel: string;
  readonly unit: "%" | "pts" | "$";
  readonly lowerIsBetter?: boolean;
  readonly getValue: (run: RunListItem) => number;
  readonly format: (v: number) => string;
}

const METRICS: Record<MetricKey, MetricDef> = {
  fcs: {
    key: "fcs",
    shortLabel: "功能合规 FCS",
    axisLabel: "功能与约束合规率 FCS (0–100)",
    unit: "pts",
    getValue: (r) => r.summary.overall.meanFcs,
    format: (v) => v.toFixed(1),
  },
  ags: {
    key: "ags",
    shortLabel: "建筑美学 AGS",
    axisLabel: "建筑几何精致度 AGS (0–100)",
    unit: "pts",
    getValue: (r) => r.summary.overall.meanAgs ?? 0,
    format: (v) => v.toFixed(1),
  },
  elp: {
    key: "elp",
    shortLabel: "空间布局 ELP",
    axisLabel: "空间布局与编辑精度 ELP (0–100)",
    unit: "pts",
    getValue: (r) => r.summary.overall.meanElp ?? 0,
    format: (v) => v.toFixed(1),
  },
  tsi: {
    key: "tsi",
    shortLabel: "结构完整 TSI",
    axisLabel: "物理结构完整性 TSI (0–100)",
    unit: "pts",
    getValue: (r) => r.summary.overall.meanTsi,
    format: (v) => v.toFixed(1),
  },
  strictPass: {
    key: "strictPass",
    shortLabel: "严格通过率",
    axisLabel: "严格门禁通过率 Strict Pass (%)",
    unit: "%",
    getValue: (r) => r.summary.overall.strictPassRate,
    format: (v) => `${v.toFixed(1)}%`,
  },
  composite: {
    key: "composite",
    shortLabel: "综合评分",
    axisLabel: "ChiselBench 综合评分 Composite (0–100)",
    unit: "pts",
    getValue: (r) => r.summary.overall.meanComposite,
    format: (v) => v.toFixed(1),
  },
  cost: {
    key: "cost",
    shortLabel: "估算成本",
    axisLabel: "单轮估算推理成本 (USD)",
    unit: "$",
    lowerIsBetter: true,
    getValue: (r) => r.estimatedCostUsd,
    format: (v) => (v > 0 ? `$${v.toFixed(4)}` : "$0.00"),
  },
};

type PresetId = "fcs_composite" | "ags_pass" | "elp_ags" | "cost_composite";

const PRESETS: Record<
  PresetId,
  { readonly label: string; readonly x: MetricKey; readonly y: MetricKey; readonly targetCorner: string }
> = {
  fcs_composite: {
    label: "合规 × 综合",
    x: "fcs",
    y: "composite",
    targetCorner: "ARCHITECTURAL FRONTIER",
  },
  ags_pass: {
    label: "美学 × 通过率",
    x: "ags",
    y: "strictPass",
    targetCorner: "HIGH CRAFT · STRICT PASS",
  },
  elp_ags: {
    label: "布局 × 美学",
    x: "elp",
    y: "ags",
    targetCorner: "SPATIAL MASTERY",
  },
  cost_composite: {
    label: "成本 × 综合",
    x: "cost",
    y: "composite",
    targetCorner: "COST-EFFICIENT FRONTIER",
  },
};

type PlotPoint = {
  readonly run: RunListItem;
  readonly x: number;
  readonly y: number;
  readonly isPareto: boolean;
  readonly style: { readonly abbr: string; readonly color: string; readonly soft: string };
};

function modelStyle(label: string): { abbr: string; color: string; soft: string } {
  const lower = label.toLowerCase();
  if (lower.includes("gemini")) return { abbr: "G", color: "#1a73e8", soft: "#e8f0fe" };
  if (lower.includes("gpt") || lower.includes("o1") || lower.includes("o3"))
    return { abbr: "OA", color: "#121316", soft: "#e7eaef" };
  if (lower.includes("claude")) return { abbr: "C", color: "#c2591a", soft: "#fbe9df" };
  if (lower.includes("deepseek")) return { abbr: "DS", color: "#2563eb", soft: "#e8efff" };
  if (lower.includes("qwen")) return { abbr: "QW", color: "#7c3aed", soft: "#f1e8ff" };
  if (lower.includes("llama")) return { abbr: "LM", color: "#0284c7", soft: "#e0f2fe" };
  return { abbr: label.slice(0, 2).toUpperCase(), color: "#121316", soft: "#eef0f4" };
}

function computeParetoIds(
  points: ReadonlyArray<{ readonly id: string; readonly x: number; readonly y: number }>,
  minimizeX: boolean,
): Set<string> {
  const sorted = [...points].sort((a, b) =>
    minimizeX ? a.x - b.x || b.y - a.y : b.x - a.x || b.y - a.y,
  );
  const frontier = new Set<string>();
  let bestY = -Infinity;
  for (const p of sorted) {
    if (p.y > bestY + 1e-9) {
      frontier.add(p.id);
      bestY = p.y;
    }
  }
  return frontier;
}

const TRACK_META: ReadonlyArray<{ readonly key: TrackName; readonly label: string; readonly sub: string }> = [
  { key: "arch_gen", label: "Arch Gen", sub: "从零建筑生成" },
  { key: "spatial_repair", label: "Spatial Repair", sub: "空间结构修复" },
  { key: "modular_edit", label: "Modular Edit", sub: "模块化精准编辑" },
  { key: "organic_sculpt", label: "Organic Sculpt", sub: "有机体素雕塑" },
];

export function GraphboardView(props: {
  readonly runs: readonly RunListItem[];
  readonly onInspectRun: (runId: string) => void;
  readonly onOpenRunDialog?: () => void;
}) {
  const [preset, setPreset] = useState<PresetId>("fcs_composite");
  const [xKey, setXKey] = useState<MetricKey>("fcs");
  const [yKey, setYKey] = useState<MetricKey>("composite");
  const [zoom, setZoom] = useState(1);
  const [hovered, setHovered] = useState<PlotPoint | null>(null);

  const handlePresetChange = (id: PresetId) => {
    setPreset(id);
    setXKey(PRESETS[id].x);
    setYKey(PRESETS[id].y);
    setZoom(1);
  };

  const xDef = METRICS[xKey];
  const yDef = METRICS[yKey];
  const minimizeX = Boolean(xDef.lowerIsBetter);

  // Strictly real LLM model runs only — never pollute with synthetic sanity baselines
  const modelRuns = useMemo(
    () => props.runs.filter((r) => !r.isBaseline),
    [props.runs],
  );

  const { points, frontierLine, maxX, maxY, xTicks, yTicks } = useMemo(() => {
    const raw = modelRuns.map((run) => ({
      id: run.runId,
      run,
      x: xDef.getValue(run),
      y: yDef.getValue(run),
    }));

    const paretoSet = computeParetoIds(raw, minimizeX);
    const pts: PlotPoint[] = raw.map((item) => ({
      run: item.run,
      x: item.x,
      y: item.y,
      isPareto: paretoSet.has(item.id),
      style: modelStyle(item.run.summary.label),
    }));

    const frontier = pts.filter((p) => p.isPareto).sort((a, b) => a.x - b.x);

    const computedMaxX =
      xDef.unit === "$"
        ? Math.max(0.04, Math.max(...pts.map((p) => p.x), 0.01) * 1.25) / zoom
        : 100 / zoom;
    const computedMaxY =
      yDef.unit === "$"
        ? Math.max(0.04, Math.max(...pts.map((p) => p.y), 0.01) * 1.25)
        : 100;

    const xt =
      xDef.unit === "$"
        ? [0, 0.25, 0.5, 0.75, 1].map((t) => t * computedMaxX)
        : [0, 20, 40, 60, 80, 100].filter((v) => v <= computedMaxX + 0.1);
    const yt =
      yDef.unit === "$"
        ? [0, 0.25, 0.5, 0.75, 1].map((t) => t * computedMaxY)
        : [0, 20, 40, 60, 80, 100];

    return {
      points: pts,
      frontierLine: frontier,
      maxX: computedMaxX,
      maxY: computedMaxY,
      xTicks: xt,
      yTicks: yt,
    };
  }, [modelRuns, xDef, yDef, minimizeX, zoom]);

  const W = 960;
  const H = 460;
  const padL = 76;
  const padR = 48;
  const padT = 40;
  const padB = 64;
  const innerX = 28;
  const innerY = 24;

  const plotL = padL;
  const plotR = W - padR;
  const plotT = padT;
  const plotB = H - padB;

  const dataL = plotL + innerX;
  const dataR = plotR - innerX;
  const dataT = plotT + innerY;
  const dataB = plotB - innerY;

  const sx = (val: number) =>
    dataL + (Math.min(Math.max(val, 0), maxX) / Math.max(1e-6, maxX)) * (dataR - dataL);
  const sy = (val: number) =>
    dataB - (Math.min(Math.max(val, 0), maxY) / Math.max(1e-6, maxY)) * (dataB - dataT);

  const metricOptions = Object.values(METRICS).map((m) => ({
    value: m.key,
    label: m.shortLabel,
  }));

  const targetCornerLabel =
    PRESETS[preset].x === xKey && PRESETS[preset].y === yKey
      ? PRESETS[preset].targetCorner
      : minimizeX
        ? "OPTIMAL FRONTIER"
        : "TOP-RIGHT FRONTIER";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 40 }}>
      <section>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
            marginBottom: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <h2 style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.02em" }}>
              Graphboard
            </h2>
            <SegmentedButton<PresetId>
              value={preset}
              onChange={handlePresetChange}
              options={[
                { value: "fcs_composite", label: PRESETS.fcs_composite.label },
                { value: "ags_pass", label: PRESETS.ags_pass.label },
                { value: "elp_ags", label: PRESETS.elp_ags.label },
                { value: "cost_composite", label: PRESETS.cost_composite.label },
              ]}
            />
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <SelectMenu<MetricKey>
              value={xKey}
              onChange={setXKey}
              align="right"
              options={metricOptions.map((o) => ({ ...o, label: `X · ${o.label}` }))}
            />
            <SelectMenu<MetricKey>
              value={yKey}
              onChange={setYKey}
              align="right"
              options={metricOptions.map((o) => ({ ...o, label: `Y · ${o.label}` }))}
            />
          </div>
        </div>

        {modelRuns.length === 0 ? (
          <div
            className="tonal-surface"
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 14,
              padding: "64px 24px",
              color: "var(--md-on-surface-variant)",
            }}
          >
            <p style={{ fontSize: 14 }}>暂无模型评测数据，运行模型后将自动绘制多维能力散点图。</p>
            {props.onOpenRunDialog && (
              <Button variant="filled" size="sm" onClick={props.onOpenRunDialog}>
                <Play size={13} />
                新建评测
              </Button>
            )}
          </div>
        ) : (
          <div className="graph-surface">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              style={{ width: "100%", height: "auto", display: "block" }}
              role="img"
              aria-label="ChiselBench Architectural Capability Graphboard"
            >
              <defs>
                <radialGradient
                  id="cb-target-glow"
                  cx={minimizeX ? "0%" : "100%"}
                  cy="0%"
                  r="65%"
                >
                  <stop offset="0%" stopColor="#137333" stopOpacity="0.10" />
                  <stop offset="55%" stopColor="#137333" stopOpacity="0.03" />
                  <stop offset="100%" stopColor="#137333" stopOpacity="0" />
                </radialGradient>
                <filter id="cb-node-shadow" x="-30%" y="-30%" width="160%" height="160%">
                  <feDropShadow dx="0" dy="2" stdDeviation="3" floodColor="#121316" floodOpacity="0.10" />
                </filter>
              </defs>

              <rect
                x={plotL}
                y={plotT}
                width={plotR - plotL}
                height={plotB - plotT}
                rx={16}
                fill="#ffffff"
              />
              <rect
                x={plotL}
                y={plotT}
                width={plotR - plotL}
                height={plotB - plotT}
                rx={16}
                fill="url(#cb-target-glow)"
              />

              {yTicks.map((tick) => {
                const py = sy(tick);
                return (
                  <g key={`y-${tick}`}>
                    <line
                      x1={plotL + 12}
                      y1={py}
                      x2={plotR - 12}
                      y2={py}
                      stroke="rgba(18, 19, 22, 0.055)"
                      strokeWidth="1"
                    />
                    <text
                      x={plotL - 12}
                      y={py + 4}
                      textAnchor="end"
                      fill="#80868b"
                      fontSize="11.5"
                      fontFamily="var(--font-mono)"
                    >
                      {yDef.unit === "$" ? `$${tick.toFixed(2)}` : yDef.unit === "%" ? `${tick}%` : tick}
                    </text>
                  </g>
                );
              })}

              {xTicks.map((tick, idx) => {
                const px = sx(tick);
                return (
                  <g key={`x-${idx}`}>
                    <line
                      x1={px}
                      y1={plotT + 12}
                      x2={px}
                      y2={plotB - 12}
                      stroke="rgba(18, 19, 22, 0.045)"
                      strokeWidth="1"
                    />
                    <text
                      x={px}
                      y={plotB + 22}
                      textAnchor="middle"
                      fill="#80868b"
                      fontSize="11.5"
                      fontFamily="var(--font-mono)"
                    >
                      {xDef.unit === "$"
                        ? `$${tick.toFixed(3)}`
                        : xDef.unit === "%"
                          ? `${tick}%`
                          : tick}
                    </text>
                  </g>
                );
              })}

              <text
                x={minimizeX ? plotL + 18 : plotR - 18}
                y={plotT + 22}
                textAnchor={minimizeX ? "start" : "end"}
                fill="#137333"
                opacity="0.72"
                fontSize="10.5"
                fontFamily="var(--font-mono)"
                fontWeight="600"
                letterSpacing="0.09em"
              >
                {targetCornerLabel}
              </text>

              <text
                x={(plotL + plotR) / 2}
                y={H - 14}
                textAnchor="middle"
                fill="#5f6368"
                fontSize="12"
                fontWeight="500"
              >
                {xDef.axisLabel}
              </text>
              <text
                x={20}
                y={(plotT + plotB) / 2}
                transform={`rotate(-90 20 ${(plotT + plotB) / 2})`}
                textAnchor="middle"
                fill="#5f6368"
                fontSize="12"
                fontWeight="500"
              >
                {yDef.axisLabel}
              </text>

              {frontierLine.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#137333"
                  strokeOpacity="0.45"
                  strokeWidth="2"
                  strokeDasharray="5 5"
                  points={frontierLine.map((p) => `${sx(p.x)},${sy(p.y)}`).join(" ")}
                />
              )}

              {hovered && (
                <g pointerEvents="none">
                  <line
                    x1={sx(hovered.x)}
                    y1={sy(hovered.y)}
                    x2={sx(hovered.x)}
                    y2={plotB}
                    stroke={hovered.style.color}
                    strokeOpacity="0.35"
                    strokeDasharray="3 3"
                  />
                  <line
                    x1={plotL}
                    y1={sy(hovered.y)}
                    x2={sx(hovered.x)}
                    y2={sy(hovered.y)}
                    stroke={hovered.style.color}
                    strokeOpacity="0.35"
                    strokeDasharray="3 3"
                  />
                </g>
              )}

              {points.map((pt) => {
                const cx = sx(pt.x);
                const cy = sy(pt.y);
                const isHov = hovered?.run.runId === pt.run.runId;
                const nearRight = cx > dataR - 110;
                const labelX = nearRight ? cx - 22 : cx + 22;
                const labelAnchor = nearRight ? "end" : "start";

                return (
                  <g
                    key={pt.run.runId}
                    style={{ cursor: "pointer" }}
                    onMouseEnter={() => setHovered(pt)}
                    onMouseLeave={() => setHovered(null)}
                    onClick={() => props.onInspectRun(pt.run.runId)}
                  >
                    {isHov && (
                      <circle cx={cx} cy={cy} r={24} fill={pt.style.color} fillOpacity="0.10" />
                    )}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isHov ? 17 : 15}
                      fill="#ffffff"
                      stroke={pt.isPareto ? pt.style.color : "rgba(18,19,22,0.16)"}
                      strokeWidth={pt.isPareto || isHov ? 2.2 : 1.2}
                      filter="url(#cb-node-shadow)"
                    />
                    <circle cx={cx} cy={cy} r={11.5} fill={pt.style.soft} />
                    <text
                      x={cx}
                      y={cy + 3.8}
                      textAnchor="middle"
                      fill={pt.style.color}
                      fontSize="10.5"
                      fontWeight="700"
                      fontFamily="var(--font-mono)"
                    >
                      {pt.style.abbr}
                    </text>

                    <text
                      x={labelX}
                      y={cy - 2}
                      textAnchor={labelAnchor}
                      fill="#121316"
                      fontSize="12.5"
                      fontWeight={pt.isPareto || isHov ? "600" : "500"}
                    >
                      {pt.run.summary.label}
                    </text>
                    <text
                      x={labelX}
                      y={cy + 13}
                      textAnchor={labelAnchor}
                      fill="#80868b"
                      fontSize="10.5"
                      fontFamily="var(--font-mono)"
                    >
                      {xDef.format(pt.x)} · {yDef.format(pt.y)}
                    </text>
                  </g>
                );
              })}
            </svg>

            {hovered ? (
              <div
                style={{
                  position: "absolute",
                  left: 20,
                  bottom: 20,
                  background: "rgba(255, 255, 255, 0.96)",
                  backdropFilter: "blur(12px)",
                  borderRadius: 16,
                  padding: "12px 16px",
                  boxShadow: "var(--md-elev-3)",
                  minWidth: 240,
                  fontSize: 12.5,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    marginBottom: 8,
                  }}
                >
                  <strong>{hovered.run.summary.label}</strong>
                  {hovered.isPareto && modelRuns.length > 1 && (
                    <span className="pill pill-pass">Frontier</span>
                  )}
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "4px 16px",
                    color: "var(--md-on-surface-variant)",
                  }}
                  className="tabular"
                >
                  <span>
                    Pass <strong style={{ color: "var(--md-on-surface)" }}>{hovered.run.summary.overall.strictPassRate}%</strong>
                  </span>
                  <span>
                    Composite <strong style={{ color: "var(--md-on-surface)" }}>{hovered.run.summary.overall.meanComposite}</strong>
                  </span>
                  <span>
                    FCS <strong style={{ color: "var(--md-on-surface)" }}>{hovered.run.summary.overall.meanFcs}</strong>
                  </span>
                  <span>
                    AGS <strong style={{ color: "var(--md-on-surface)" }}>{hovered.run.summary.overall.meanAgs ?? "—"}</strong>
                  </span>
                </div>
              </div>
            ) : (
              modelRuns.length === 1 &&
              props.onOpenRunDialog && (
                <button
                  type="button"
                  onClick={props.onOpenRunDialog}
                  style={{
                    position: "absolute",
                    left: 22,
                    bottom: 22,
                    border: "none",
                    borderRadius: 9999,
                    background: "rgba(255,255,255,0.92)",
                    backdropFilter: "blur(8px)",
                    padding: "7px 14px",
                    fontSize: 12,
                    color: "var(--md-on-surface-variant)",
                    boxShadow: "var(--md-elev-1)",
                    cursor: "pointer",
                  }}
                >
                  + 再运行一个模型以生成多模型帕累托前沿
                </button>
              )
            )}

            <div className="vals-controls">
              <IconButton label="放大 X 轴" onClick={() => setZoom((z) => Math.min(4, z * 1.25))}>
                <ZoomIn size={15} />
              </IconButton>
              <IconButton label="缩小 X 轴" onClick={() => setZoom((z) => Math.max(1, z / 1.25))}>
                <ZoomOut size={15} />
              </IconButton>
              <IconButton label="重置视角" onClick={() => setZoom(1)}>
                <RotateCcw size={15} />
              </IconButton>
            </div>
          </div>
        )}
      </section>

      {modelRuns.length > 0 && (
        <section>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 12,
              marginBottom: 18,
            }}
          >
            <h3 style={{ fontSize: 18, fontWeight: 600, letterSpacing: "-0.015em" }}>
              四大赛道能力分布
            </h3>
            <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              {modelRuns.slice(0, 6).map((run) => {
                const st = modelStyle(run.summary.label);
                return (
                  <button
                    key={run.runId}
                    type="button"
                    onClick={() => props.onInspectRun(run.runId)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      border: "none",
                      background: "none",
                      cursor: "pointer",
                      fontSize: 12.5,
                      color: "var(--md-on-surface-variant)",
                    }}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 99,
                        background: st.color,
                      }}
                    />
                    {run.summary.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: 16,
            }}
          >
            {TRACK_META.map((tr) => (
              <div key={tr.key} className="tonal-surface" style={{ padding: "20px 22px" }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "baseline",
                    marginBottom: 16,
                  }}
                >
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{tr.label}</span>
                  <span style={{ fontSize: 12, color: "var(--md-on-surface-muted)" }}>{tr.sub}</span>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {modelRuns.slice(0, 6).map((run) => {
                    const t = run.summary.byTrack.find((b) => b.track === tr.key);
                    const val = t?.meanComposite ?? 0;
                    const st = modelStyle(run.summary.label);
                    return (
                      <div
                        key={run.runId}
                        style={{ cursor: "pointer" }}
                        onClick={() => props.onInspectRun(run.runId)}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            fontSize: 12.5,
                            marginBottom: 6,
                          }}
                        >
                          <span style={{ color: "var(--md-on-surface-variant)" }}>
                            {run.summary.label}
                          </span>
                          <span className="tabular" style={{ fontWeight: 600 }}>
                            {t ? val.toFixed(1) : "—"}
                          </span>
                        </div>
                        <div
                          style={{
                            height: 5,
                            borderRadius: 99,
                            background: "var(--md-surface-container-high)",
                            overflow: "hidden",
                          }}
                        >
                          <div
                            style={{
                              width: `${Math.min(100, val)}%`,
                              height: "100%",
                              borderRadius: 99,
                              background: st.color,
                              transition: "width 240ms var(--md-motion)",
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
