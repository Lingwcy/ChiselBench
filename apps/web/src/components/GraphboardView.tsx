"use client";

import { useMemo, useState } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import type { RunListItem, TrackName } from "@/lib/types";

type AxisPreset = "pass_vs_cost" | "composite_vs_cost" | "ags_vs_pass";

type PlotPoint = {
  readonly run: RunListItem;
  readonly x: number;
  readonly y: number;
  readonly isPareto: boolean;
  readonly badge: { readonly text: string; readonly bg: string; readonly fg: string };
};

function providerBadge(label: string): { text: string; bg: string; fg: string } {
  const lower = label.toLowerCase();
  if (lower.includes("gemini")) return { text: "G", bg: "#e8f0fe", fg: "#1a73e8" };
  if (lower.includes("gpt") || lower.includes("o1") || lower.includes("o3"))
    return { text: "OA", bg: "#111315", fg: "#ffffff" };
  if (lower.includes("claude")) return { text: "A\\", bg: "#f6dfd4", fg: "#8a3b12" };
  if (lower.includes("deepseek")) return { text: "DS", bg: "#e6f0ff", fg: "#2557d6" };
  if (lower.includes("qwen")) return { text: "QW", bg: "#efe6ff", fg: "#6d28d9" };
  if (lower.includes("reference") || lower.includes("gold"))
    return { text: "★", bg: "#e6f4ea", fg: "#188038" };
  if (lower.includes("naive")) return { text: "□", bg: "#f1f3f4", fg: "#5f6368" };
  return { text: label.slice(0, 2).toUpperCase(), bg: "#e8eaed", fg: "#111315" };
}

/**
 * Computes the upper-left Pareto frontier (minimize X, maximize Y) for Cost vs Performance,
 * or upper-right frontier (maximize X, maximize Y) for AGS vs Pass.
 */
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

const TRACK_LABELS: Record<TrackName, string> = {
  arch_gen: "Arch Gen",
  spatial_repair: "Spatial Repair",
  modular_edit: "Modular Edit",
  organic_sculpt: "Organic Sculpt",
};

/**
 * VALS-inspired Pareto Frontier Graphboard + 4-Track Comparative Bar Chart.
 */
export function GraphboardView(props: {
  readonly runs: readonly RunListItem[];
  readonly onInspectRun: (runId: string) => void;
}) {
  const [preset, setPreset] = useState<AxisPreset>("composite_vs_cost");
  const [includeBaselines, setIncludeBaselines] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [hovered, setHovered] = useState<PlotPoint | null>(null);

  const visibleRuns = useMemo(
    () => props.runs.filter((r) => includeBaselines || !r.isBaseline),
    [props.runs, includeBaselines],
  );

  const minimizeX = preset !== "ags_vs_pass";

  const { points, frontierLine, maxX, minY, maxY, bestY, lowestX } = useMemo(() => {
    const raw = visibleRuns.map((run) => {
      const o = run.summary.overall;
      const x =
        preset === "ags_vs_pass"
          ? (o.meanAgs ?? 0)
          : run.estimatedCostUsd;
      const y =
        preset === "composite_vs_cost"
          ? o.meanComposite
          : o.strictPassRate;
      return { id: run.runId, run, x, y };
    });

    const paretoSet = computeParetoIds(raw, minimizeX);
    const pts: PlotPoint[] = raw.map((item) => ({
      run: item.run,
      x: item.x,
      y: item.y,
      isPareto: paretoSet.has(item.id),
      badge: providerBadge(item.run.summary.label),
    }));

    const frontier = pts
      .filter((p) => p.isPareto)
      .sort((a, b) => a.x - b.x);

    const rawMaxX = Math.max(...pts.map((p) => p.x), preset === "ags_vs_pass" ? 100 : 0.1);
    const paddedMaxX = preset === "ags_vs_pass" ? 100 : Math.max(0.05, rawMaxX * 1.25);
    const computedBestY = pts.length > 0 ? Math.max(...pts.map((p) => p.y)) : 100;
    const computedLowestX = pts.length > 0 ? Math.min(...pts.map((p) => p.x)) : 0;

    return {
      points: pts,
      frontierLine: frontier,
      maxX: paddedMaxX / zoom,
      minY: 0,
      maxY: 105,
      bestY: computedBestY,
      lowestX: computedLowestX,
    };
  }, [visibleRuns, preset, minimizeX, zoom]);

  const W = 980;
  const H = 470;
  const padL = 62;
  const padR = 36;
  const padT = 36;
  const padB = 48;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const sx = (val: number) => padL + (Math.min(val, maxX) / Math.max(1e-6, maxX)) * plotW;
  const sy = (val: number) => padT + (1 - (val - minY) / (maxY - minY)) * plotH;

  const midX = padL + plotW * 0.5;
  const midY = padT + plotH * 0.48;

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * maxX);
  const yTicks = [0, 25, 50, 75, 100];

  const xAxisTitle =
    preset === "ags_vs_pass" ? "AGS Architectural Richness (0–100)" : "Estimated Run Cost (USD)";
  const yAxisTitle =
    preset === "composite_vs_cost" ? "Composite Score (0–100)" : "Strict Pass Rate (%)";

  const tracks: readonly TrackName[] = [
    "arch_gen",
    "spatial_repair",
    "modular_edit",
    "organic_sculpt",
  ];

  const barColors = ["#188038", "#1a73e8", "#a142f4", "#ea4335", "#fbbc04", "#5f6368"];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <div className="m3-card">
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
          <div>
            <h2 style={{ fontSize: 20, fontWeight: 600 }}>
              Pareto Frontier Graphboard
            </h2>
            <p style={{ fontSize: 13.5, color: "var(--md-on-surface-variant)", marginTop: 3 }}>
              参考 VALS 帕累托前沿视图：左上角为高性价比高效区（EFFICIENT），绿线连接帕累托最优模型。点击节点可直接下钻报告。
            </p>
          </div>

          <div className="chip-row">
            <button
              className={`m3-chip ${preset === "composite_vs_cost" ? "selected" : ""}`}
              onClick={() => setPreset("composite_vs_cost")}
            >
              Composite vs Cost
            </button>
            <button
              className={`m3-chip ${preset === "pass_vs_cost" ? "selected" : ""}`}
              onClick={() => setPreset("pass_vs_cost")}
            >
              Strict Pass % vs Cost
            </button>
            <button
              className={`m3-chip ${preset === "ags_vs_pass" ? "selected" : ""}`}
              onClick={() => setPreset("ags_vs_pass")}
            >
              Strict Pass % vs AGS
            </button>
            <button
              className={`m3-chip ${includeBaselines ? "selected" : ""}`}
              onClick={() => setIncludeBaselines((v) => !v)}
            >
              显示离线基线
            </button>
          </div>
        </div>

        <div className="vals-canvas-wrap">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            style={{ width: "100%", height: "auto", display: "block" }}
            role="img"
            aria-label="ChiselBench Pareto Frontier Graphboard"
          >
            {/* Quadrants (VALS EFFICIENT / INEFFICIENT) */}
            {minimizeX ? (
              <>
                <rect
                  x={padL}
                  y={padT}
                  width={midX - padL}
                  height={midY - padT}
                  fill="rgba(24, 128, 56, 0.08)"
                />
                <text
                  x={midX - 10}
                  y={padT + 18}
                  textAnchor="end"
                  fill="#188038"
                  fontSize="11"
                  fontFamily="var(--font-mono)"
                  fontWeight="600"
                  letterSpacing="0.08em"
                >
                  EFFICIENT
                </text>

                <rect
                  x={midX}
                  y={midY}
                  width={padL + plotW - midX}
                  height={padT + plotH - midY}
                  fill="rgba(217, 48, 37, 0.07)"
                />
                <text
                  x={midX + 10}
                  y={padT + plotH - 10}
                  textAnchor="start"
                  fill="#a50e0e"
                  fontSize="11"
                  fontFamily="var(--font-mono)"
                  fontWeight="600"
                  letterSpacing="0.08em"
                >
                  INEFFICIENT
                </text>
              </>
            ) : (
              <>
                <rect
                  x={midX}
                  y={padT}
                  width={padL + plotW - midX}
                  height={midY - padT}
                  fill="rgba(24, 128, 56, 0.08)"
                />
                <text
                  x={padL + plotW - 10}
                  y={padT + 18}
                  textAnchor="end"
                  fill="#188038"
                  fontSize="11"
                  fontFamily="var(--font-mono)"
                  fontWeight="600"
                  letterSpacing="0.08em"
                >
                  HIGH CRAFT + HIGH PASS
                </text>
              </>
            )}

            {/* Axes */}
            <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="#dadce0" />
            <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="#dadce0" />

            {/* Reference dashed lines: BEST PERFORMANCE & LOWEST COST */}
            {points.length > 0 && (
              <>
                <line
                  x1={padL}
                  y1={sy(bestY)}
                  x2={padL + plotW}
                  y2={sy(bestY)}
                  stroke="#9aa0a6"
                  strokeDasharray="4 4"
                />
                <text
                  x={padL + plotW - 6}
                  y={sy(bestY) - 6}
                  textAnchor="end"
                  fill="#5f6368"
                  fontSize="10.5"
                  fontFamily="var(--font-mono)"
                >
                  BEST PERFORMANCE ({bestY.toFixed(1)})
                </text>

                {minimizeX && (
                  <>
                    <line
                      x1={sx(lowestX)}
                      y1={padT}
                      x2={sx(lowestX)}
                      y2={padT + plotH}
                      stroke="#9aa0a6"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={sx(lowestX) - 6}
                      y={padT + plotH - 12}
                      transform={`rotate(-90 ${sx(lowestX) - 6} ${padT + plotH - 12})`}
                      fill="#5f6368"
                      fontSize="10.5"
                      fontFamily="var(--font-mono)"
                    >
                      LOWEST COST
                    </text>
                  </>
                )}
              </>
            )}

            {/* Y Ticks */}
            {yTicks.map((tick) => (
              <g key={tick}>
                <text
                  x={padL - 10}
                  y={sy(tick) + 4}
                  textAnchor="end"
                  fill="#5f6368"
                  fontSize="11"
                  fontFamily="var(--font-mono)"
                >
                  {preset === "composite_vs_cost" ? tick : `${tick}%`}
                </text>
              </g>
            ))}

            {/* X Ticks */}
            {xTicks.map((tick, i) => (
              <text
                key={i}
                x={sx(tick)}
                y={padT + plotH + 22}
                textAnchor="middle"
                fill="#5f6368"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {preset === "ags_vs_pass" ? tick.toFixed(0) : `$${tick.toFixed(3)}`}
              </text>
            ))}

            <text
              x={padL + plotW / 2}
              y={H - 6}
              textAnchor="middle"
              fill="#5f6368"
              fontSize="11.5"
              fontWeight="500"
            >
              {xAxisTitle}
            </text>
            <text
              x={16}
              y={padT + plotH / 2}
              transform={`rotate(-90 16 ${padT + plotH / 2})`}
              textAnchor="middle"
              fill="#5f6368"
              fontSize="11.5"
              fontWeight="500"
            >
              {yAxisTitle}
            </text>

            {/* Pareto Frontier Polyline */}
            {frontierLine.length > 1 && (
              <polyline
                fill="none"
                stroke="#188038"
                strokeWidth="1.8"
                points={frontierLine.map((p) => `${sx(p.x)},${sy(p.y)}`).join(" ")}
              />
            )}

            {/* Model Badges */}
            {points.map((pt) => {
              const cx = sx(pt.x);
              const cy = sy(pt.y);
              const isHov = hovered?.run.runId === pt.run.runId;
              return (
                <g
                  key={pt.run.runId}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => setHovered(pt)}
                  onMouseLeave={() => setHovered(null)}
                  onClick={() => props.onInspectRun(pt.run.runId)}
                >
                  <rect
                    x={cx - 15}
                    y={cy - 15}
                    width={30}
                    height={30}
                    rx={6}
                    fill={pt.isPareto ? "#ffffff" : pt.badge.bg}
                    stroke={pt.isPareto ? "#188038" : isHov ? "#1a73e8" : "#dadce0"}
                    strokeWidth={pt.isPareto || isHov ? 2 : 1.2}
                  />
                  <text
                    x={cx}
                    y={cy + 4}
                    textAnchor="middle"
                    fill={pt.isPareto ? "#111315" : pt.badge.fg}
                    fontSize="11"
                    fontWeight="700"
                    fontFamily="var(--font-mono)"
                  >
                    {pt.badge.text}
                  </text>
                  <text
                    x={cx}
                    y={cy - 21}
                    textAnchor="middle"
                    fill="#111315"
                    fontSize="11.5"
                    fontWeight={pt.isPareto ? "600" : "500"}
                  >
                    {pt.run.summary.label}
                  </text>
                </g>
              );
            })}
          </svg>

          {hovered && (
            <div
              style={{
                position: "absolute",
                left: 16,
                bottom: 16,
                background: "rgba(255,255,255,0.96)",
                border: "1px solid var(--md-outline)",
                borderRadius: 14,
                padding: "12px 16px",
                boxShadow: "var(--shadow-float)",
                minWidth: 250,
                fontSize: 12.5,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 6 }}>
                <strong>{hovered.run.summary.label}</strong>
                {hovered.isPareto && <span className="status-badge status-pass">Pareto Optimal</span>}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 14px" }} className="tabular">
                <span>Strict Pass: <strong>{hovered.run.summary.overall.strictPassRate}%</strong></span>
                <span>Composite: <strong>{hovered.run.summary.overall.meanComposite}</strong></span>
                <span>AGS: <strong>{hovered.run.summary.overall.meanAgs ?? "—"}</strong></span>
                <span>Cost: <strong>${hovered.run.estimatedCostUsd.toFixed(4)}</strong></span>
              </div>
            </div>
          )}

          <div className="vals-controls">
            <button
              className="vals-ctrl-btn"
              title="Zoom In"
              onClick={() => setZoom((z) => Math.min(4, z * 1.25))}
            >
              <ZoomIn size={15} />
            </button>
            <button
              className="vals-ctrl-btn"
              title="Zoom Out"
              onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}
            >
              <ZoomOut size={15} />
            </button>
            <button className="vals-ctrl-btn" title="Reset Zoom" onClick={() => setZoom(1)}>
              <RotateCcw size={15} />
            </button>
          </div>
        </div>
      </div>

      {/* 4-Track Comparative Bar Chart */}
      <div className="m3-card">
        <h3 style={{ fontSize: 17, fontWeight: 600, marginBottom: 6 }}>
          四大赛道横向对比（Composite Score）
        </h3>
        <p style={{ fontSize: 13, color: "var(--md-on-surface-variant)", marginBottom: 18 }}>
          直观对比不同模型在建筑生成、空间修复、模块化编辑、有机雕塑四大维度的能力短板。
        </p>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
          {tracks.map((tr) => (
            <div key={tr} className="m3-card-tonal">
              <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 12 }}>
                {TRACK_LABELS[tr]}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {visibleRuns.slice(0, 6).map((run, idx) => {
                  const t = run.summary.byTrack.find((b) => b.track === tr);
                  const val = t?.meanComposite ?? 0;
                  return (
                    <div key={run.runId}>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          fontSize: 12.5,
                          marginBottom: 4,
                        }}
                      >
                        <span style={{ fontWeight: 500 }}>{run.summary.label}</span>
                        <span className="tabular" style={{ fontWeight: 600 }}>
                          {t ? `${val.toFixed(1)} (${t.strictPassRate}%)` : "—"}
                        </span>
                      </div>
                      <div
                        style={{
                          height: 7,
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
                            background: barColors[idx % barColors.length],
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
      </div>
    </div>
  );
}
