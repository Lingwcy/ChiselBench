"use client";

import { useMemo, useState } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import type { RunListItem, TrackName } from "@/lib/types";
import { Button, IconButton, SegmentedButton } from "./md3";

type AxisPreset = "composite_vs_cost" | "pass_vs_cost" | "ags_vs_pass";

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
    return { text: "OA", bg: "#121316", fg: "#ffffff" };
  if (lower.includes("claude")) return { text: "A\\", bg: "#f6dfd4", fg: "#8a3b12" };
  if (lower.includes("deepseek")) return { text: "DS", bg: "#e6f0ff", fg: "#2557d6" };
  if (lower.includes("qwen")) return { text: "QW", bg: "#efe6ff", fg: "#6d28d9" };
  if (lower.includes("reference") || lower.includes("gold"))
    return { text: "★", bg: "#e6f4ea", fg: "#137333" };
  if (lower.includes("naive")) return { text: "□", bg: "#e7eaef", fg: "#5f6368" };
  return { text: label.slice(0, 2).toUpperCase(), bg: "#e7eaef", fg: "#121316" };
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

const TRACK_LABELS: Record<TrackName, string> = {
  arch_gen: "Arch Gen",
  spatial_repair: "Spatial Repair",
  modular_edit: "Modular Edit",
  organic_sculpt: "Organic Sculpt",
};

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
      const x = preset === "ags_vs_pass" ? (o.meanAgs ?? 0) : run.estimatedCostUsd;
      const y = preset === "composite_vs_cost" ? o.meanComposite : o.strictPassRate;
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

    const frontier = pts.filter((p) => p.isPareto).sort((a, b) => a.x - b.x);
    const rawMaxX = Math.max(...pts.map((p) => p.x), preset === "ags_vs_pass" ? 100 : 0.1);
    const paddedMaxX = preset === "ags_vs_pass" ? 100 : Math.max(0.05, rawMaxX * 1.25);

    return {
      points: pts,
      frontierLine: frontier,
      maxX: paddedMaxX / zoom,
      minY: 0,
      maxY: 105,
      bestY: pts.length > 0 ? Math.max(...pts.map((p) => p.y)) : 100,
      lowestX: pts.length > 0 ? Math.min(...pts.map((p) => p.x)) : 0,
    };
  }, [visibleRuns, preset, minimizeX, zoom]);

  const W = 980;
  const H = 460;
  const padL = 58;
  const padR = 32;
  const padT = 32;
  const padB = 44;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const sx = (val: number) => padL + (Math.min(val, maxX) / Math.max(1e-6, maxX)) * plotW;
  const sy = (val: number) => padT + (1 - (val - minY) / (maxY - minY)) * plotH;

  const midX = padL + plotW * 0.5;
  const midY = padT + plotH * 0.48;

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * maxX);
  const yTicks = [0, 25, 50, 75, 100];

  const tracks: readonly TrackName[] = [
    "arch_gen",
    "spatial_repair",
    "modular_edit",
    "organic_sculpt",
  ];
  const barColors = ["#137333", "#1a73e8", "#7c3aed", "#d93025", "#e37400", "#5f6368"];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 36 }}>
      <section>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 14,
            marginBottom: 18,
          }}
        >
          <h2 style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.02em" }}>
            Pareto Graphboard
          </h2>

          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <SegmentedButton
              value={preset}
              onChange={setPreset}
              options={[
                { value: "composite_vs_cost", label: "Composite / Cost" },
                { value: "pass_vs_cost", label: "Pass % / Cost" },
                { value: "ags_vs_pass", label: "Pass % / AGS" },
              ]}
            />
            <Button
              variant={includeBaselines ? "tonal" : "text"}
              size="sm"
              onClick={() => setIncludeBaselines((v) => !v)}
            >
              {includeBaselines ? "含基线" : "仅模型"}
            </Button>
          </div>
        </div>

        <div className="vals-canvas-wrap">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            style={{ width: "100%", height: "auto", display: "block" }}
            role="img"
            aria-label="ChiselBench Pareto Frontier Graphboard"
          >
            {minimizeX ? (
              <>
                <rect
                  x={padL}
                  y={padT}
                  width={midX - padL}
                  height={midY - padT}
                  fill="rgba(19, 115, 51, 0.075)"
                />
                <text
                  x={midX - 10}
                  y={padT + 18}
                  textAnchor="end"
                  fill="#137333"
                  fontSize="10.5"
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
                  fill="rgba(197, 34, 31, 0.055)"
                />
                <text
                  x={midX + 10}
                  y={padT + plotH - 10}
                  textAnchor="start"
                  fill="#9b1c1c"
                  fontSize="10.5"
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
                  fill="rgba(19, 115, 51, 0.075)"
                />
                <text
                  x={padL + plotW - 10}
                  y={padT + 18}
                  textAnchor="end"
                  fill="#137333"
                  fontSize="10.5"
                  fontFamily="var(--font-mono)"
                  fontWeight="600"
                  letterSpacing="0.08em"
                >
                  HIGH CRAFT
                </text>
              </>
            )}

            <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="rgba(18,19,22,0.12)" />
            <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="rgba(18,19,22,0.12)" />

            {points.length > 0 && (
              <>
                <line
                  x1={padL}
                  y1={sy(bestY)}
                  x2={padL + plotW}
                  y2={sy(bestY)}
                  stroke="rgba(18,19,22,0.22)"
                  strokeDasharray="4 4"
                />
                <text
                  x={padL + plotW - 6}
                  y={sy(bestY) - 6}
                  textAnchor="end"
                  fill="#5f6368"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                >
                  BEST {bestY.toFixed(1)}
                </text>

                {minimizeX && (
                  <>
                    <line
                      x1={sx(lowestX)}
                      y1={padT}
                      x2={sx(lowestX)}
                      y2={padT + plotH}
                      stroke="rgba(18,19,22,0.22)"
                      strokeDasharray="4 4"
                    />
                    <text
                      x={sx(lowestX) - 6}
                      y={padT + plotH - 12}
                      transform={`rotate(-90 ${sx(lowestX) - 6} ${padT + plotH - 12})`}
                      fill="#5f6368"
                      fontSize="10"
                      fontFamily="var(--font-mono)"
                    >
                      LOWEST COST
                    </text>
                  </>
                )}
              </>
            )}

            {yTicks.map((tick) => (
              <text
                key={tick}
                x={padL - 10}
                y={sy(tick) + 4}
                textAnchor="end"
                fill="#5f6368"
                fontSize="11"
                fontFamily="var(--font-mono)"
              >
                {preset === "composite_vs_cost" ? tick : `${tick}%`}
              </text>
            ))}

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

            {frontierLine.length > 1 && (
              <polyline
                fill="none"
                stroke="#137333"
                strokeWidth="1.75"
                points={frontierLine.map((p) => `${sx(p.x)},${sy(p.y)}`).join(" ")}
              />
            )}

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
                    rx={7}
                    fill={pt.isPareto ? "#ffffff" : pt.badge.bg}
                    stroke={pt.isPareto ? "#137333" : isHov ? "#1a73e8" : "rgba(18,19,22,0.12)"}
                    strokeWidth={pt.isPareto || isHov ? 1.8 : 1}
                  />
                  <text
                    x={cx}
                    y={cy + 4}
                    textAnchor="middle"
                    fill={pt.isPareto ? "#121316" : pt.badge.fg}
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
                    fill="#121316"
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
                background: "rgba(255,255,255,0.95)",
                backdropFilter: "blur(10px)",
                borderRadius: 16,
                padding: "12px 16px",
                boxShadow: "var(--md-elev-3)",
                minWidth: 230,
                fontSize: 12.5,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 8 }}>
                <strong>{hovered.run.summary.label}</strong>
                {hovered.isPareto && <span className="pill pill-pass">Pareto</span>}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 14px", color: "var(--md-on-surface-variant)" }} className="tabular">
                <span>Pass <strong style={{ color: "var(--md-on-surface)" }}>{hovered.run.summary.overall.strictPassRate}%</strong></span>
                <span>Composite <strong style={{ color: "var(--md-on-surface)" }}>{hovered.run.summary.overall.meanComposite}</strong></span>
                <span>AGS <strong style={{ color: "var(--md-on-surface)" }}>{hovered.run.summary.overall.meanAgs ?? "—"}</strong></span>
                <span>Cost <strong style={{ color: "var(--md-on-surface)" }}>${hovered.run.estimatedCostUsd.toFixed(4)}</strong></span>
              </div>
            </div>
          )}

          <div className="vals-controls">
            <IconButton label="放大" onClick={() => setZoom((z) => Math.min(4, z * 1.25))}>
              <ZoomIn size={15} />
            </IconButton>
            <IconButton label="缩小" onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}>
              <ZoomOut size={15} />
            </IconButton>
            <IconButton label="重置缩放" onClick={() => setZoom(1)}>
              <RotateCcw size={15} />
            </IconButton>
          </div>
        </div>
      </section>

      <section>
        <h3 style={{ fontSize: 17, fontWeight: 600, letterSpacing: "-0.015em", marginBottom: 16 }}>
          四大赛道对比
        </h3>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
          {tracks.map((tr) => (
            <div key={tr} className="tonal-surface" style={{ padding: 20 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 14 }}>
                {TRACK_LABELS[tr]}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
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
                          marginBottom: 5,
                        }}
                      >
                        <span style={{ color: "var(--md-on-surface-variant)" }}>{run.summary.label}</span>
                        <span className="tabular" style={{ fontWeight: 600 }}>
                          {t ? val.toFixed(1) : "—"}
                        </span>
                      </div>
                      <div
                        style={{
                          height: 6,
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
      </section>
    </div>
  );
}
