"use client";

import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  Cpu,
  KeyRound,
  Play,
  ShieldCheck,
  Terminal,
  Zap,
} from "lucide-react";
import type { BenchmarkJob } from "@/lib/types";

export function GuidedRunner(props: {
  readonly jobs: readonly BenchmarkJob[];
  readonly onJobStarted: (job: BenchmarkJob) => void;
  readonly onOpenRun: (runId: string) => void;
}) {
  const [mode, setMode] = useState<"baseline" | "llm">("baseline");
  const [baseline, setBaseline] = useState<"reference" | "naive">("reference");
  const [model, setModel] = useState("deepseek-chat");
  const [baseUrl, setBaseUrl] = useState("https://api.deepseek.com/v1");
  const [apiKey, setApiKey] = useState("");
  const [split, setSplit] = useState<"test" | "dev" | "all">("test");
  const [regime, setRegime] = useState<"full_dsl" | "primitive_only">("full_dsl");
  const [agentMode, setAgentMode] = useState<"tool_calling" | "json_loop">("tool_calling");
  const [feedback, setFeedback] = useState<"lint_slice2d" | "lint_only" | "single_shot">(
    "lint_slice2d",
  );
  const [maxTurns, setMaxTurns] = useState(5);
  const [concurrency, setConcurrency] = useState(2);
  const [runId, setRunId] = useState("");
  const [isolated, setIsolated] = useState(true);
  const [exportArtifacts, setExportArtifacts] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const cliPreview = useMemo(() => {
    if (mode === "baseline") {
      const targetId = runId.trim() || `baseline_${baseline}${split !== "all" ? `_${split}` : ""}`;
      return [
        "node --no-warnings --experimental-strip-types packages/bench/src/cli.ts eval",
        `--baseline=${baseline}`,
        split !== "all" ? `--split=${split}` : "",
        `--regime=${regime}`,
        isolated ? "--isolated --concurrency=4" : "",
        exportArtifacts ? "--export-artifacts" : "",
        `--run-dir=runs/${targetId}`,
      ]
        .filter(Boolean)
        .join(" ");
    }
    const targetId =
      runId.trim() || `${model.replace(/[^a-zA-Z0-9_-]+/g, "_")}_${agentMode}_${split}`;
    return [
      `OPENAI_API_KEY="***"`,
      "node --no-warnings --experimental-strip-types packages/bench/src/cli.ts run",
      `--model=${model}`,
      baseUrl.trim() ? `--base-url=${baseUrl.trim()}` : "",
      `--agent-mode=${agentMode}`,
      `--regime=${regime}`,
      `--feedback=${feedback}`,
      split !== "all" ? `--split=${split}` : "",
      `--max-turns=${maxTurns}`,
      `--concurrency=${concurrency}`,
      isolated ? "--isolated" : "",
      exportArtifacts ? "--export-artifacts" : "",
      "--resume",
      `--run-id=${targetId}`,
    ]
      .filter(Boolean)
      .join(" ");
  }, [
    mode,
    baseline,
    model,
    baseUrl,
    split,
    regime,
    agentMode,
    feedback,
    maxTurns,
    concurrency,
    runId,
    isolated,
    exportArtifacts,
  ]);

  const handleCopyCli = async () => {
    await navigator.clipboard.writeText(cliPreview);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleLaunch = async () => {
    setErrorMsg(null);
    if (mode === "llm" && !apiKey.trim()) {
      setErrorMsg("请填写 API Key（仅通过内存子进程环境变量传入，不会写入磁盘）。");
      return;
    }
    setSubmitting(true);
    try {
      const payload =
        mode === "baseline"
          ? {
              kind: "eval_baseline",
              baseline,
              split,
              regime,
              isolated,
              exportArtifacts,
              ...(runId.trim() ? { runId: runId.trim() } : {}),
            }
          : {
              kind: "run_llm",
              model: model.trim(),
              baseUrl: baseUrl.trim(),
              apiKey: apiKey.trim(),
              agentMode,
              regime,
              feedback,
              split,
              maxTurns,
              concurrency,
              isolated,
              exportArtifacts,
              resume: true,
              ...(runId.trim() ? { runId: runId.trim() } : {}),
            };

      const res = await fetch("/api/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { job?: BenchmarkJob; error?: string };
      if (!res.ok || !data.job) {
        throw new Error(data.error ?? "启动本地评测任务失败");
      }
      props.onJobStarted(data.job);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const latestJob = props.jobs[0];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div className="m3-card">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: 12,
            marginBottom: 20,
          }}
        >
          <div>
            <h2 style={{ fontSize: 20, fontWeight: 600, letterSpacing: "-0.01em" }}>
              引导式本地评测工作台
            </h2>
            <p style={{ fontSize: 14, color: "var(--md-on-surface-variant)", marginTop: 4 }}>
              按步骤选择评测模式、数据集划分与工具隔离配置，直接在本地执行并自动刷新榜单与报告。
            </p>
          </div>
          <div className="chip-row">
            <button
              className={`m3-chip ${mode === "baseline" ? "selected" : ""}`}
              onClick={() => setMode("baseline")}
            >
              <ShieldCheck size={14} />
              离线基线验证（免费）
            </button>
            <button
              className={`m3-chip ${mode === "llm" ? "selected" : ""}`}
              onClick={() => setMode("llm")}
            >
              <Cpu size={14} />
              实测大模型（OpenAI 兼容 API）
            </button>
          </div>
        </div>

        <div className="form-grid">
          {mode === "baseline" ? (
            <div className="field-group">
              <label className="field-label">基线类型</label>
              <select
                className="m3-select"
                value={baseline}
                onChange={(e) => setBaseline(e.target.value as "reference" | "naive")}
              >
                <option value="reference">reference-gold（标准参考解，100% 校验上限）</option>
                <option value="naive">naive-box（简易石盒基线，0% 防刷分下限）</option>
              </select>
            </div>
          ) : (
            <>
              <div className="field-group">
                <label className="field-label">模型名称（Model ID）</label>
                <input
                  className="m3-input"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="deepseek-chat / gpt-4o / claude-sonnet-4"
                />
              </div>
              <div className="field-group">
                <label className="field-label">API Base URL</label>
                <input
                  className="m3-input"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                />
              </div>
              <div className="field-group">
                <label className="field-label" style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <KeyRound size={12} /> API Key（仅内存传入，不落盘）
                </label>
                <input
                  className="m3-input"
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-..."
                />
              </div>
            </>
          )}

          <div className="field-group">
            <label className="field-label">数据集划分（Split）</label>
            <select
              className="m3-select"
              value={split}
              onChange={(e) => setSplit(e.target.value as "test" | "dev" | "all")}
            >
              <option value="test">test（16 题官方测试集，含 4 个 .schem 蓝图）</option>
              <option value="dev">dev（16 题开发调优集）</option>
              <option value="all">all（全量 32 题）</option>
            </select>
          </div>

          <div className="field-group">
            <label className="field-label">工具权限（Tool Regime）</label>
            <select
              className="m3-select"
              value={regime}
              onChange={(e) => setRegime(e.target.value as "full_dsl" | "primitive_only")}
            >
              <option value="full_dsl">full_dsl（完整建筑 DSL + 底层图元）</option>
              <option value="primitive_only">primitive_only（仅底层逐块图元，用于消融实验）</option>
            </select>
          </div>

          {mode === "llm" && (
            <>
              <div className="field-group">
                <label className="field-label">Agent 交互模式</label>
                <select
                  className="m3-select"
                  value={agentMode}
                  onChange={(e) => setAgentMode(e.target.value as "tool_calling" | "json_loop")}
                >
                  <option value="tool_calling">tool_calling（原生多轮工具调用）</option>
                  <option value="json_loop">json_loop（结构化 JSON 迭代）</option>
                </select>
              </div>
              <div className="field-group">
                <label className="field-label">反馈机制（Feedback）</label>
                <select
                  className="m3-select"
                  value={feedback}
                  onChange={(e) =>
                    setFeedback(e.target.value as "lint_slice2d" | "lint_only" | "single_shot")
                  }
                >
                  <option value="lint_slice2d">lint_slice2d（物理 Linter + 2D 平面切片）</option>
                  <option value="lint_only">lint_only（仅物理 Linter）</option>
                  <option value="single_shot">single_shot（单轮零反馈盲写）</option>
                </select>
              </div>
              <div className="field-group">
                <label className="field-label">最大轮次 / 并发数</label>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <input
                    className="m3-input"
                    type="number"
                    min={1}
                    max={12}
                    value={maxTurns}
                    onChange={(e) => setMaxTurns(Number(e.target.value))}
                    title="Max Turns"
                  />
                  <input
                    className="m3-input"
                    type="number"
                    min={1}
                    max={8}
                    value={concurrency}
                    onChange={(e) => setConcurrency(Number(e.target.value))}
                    title="Concurrency"
                  />
                </div>
              </div>
            </>
          )}

          <div className="field-group">
            <label className="field-label">自定义 Run ID（可选）</label>
            <input
              className="m3-input"
              value={runId}
              onChange={(e) => setRunId(e.target.value)}
              placeholder="留空则按模型与配置自动命名"
            />
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 14,
            marginTop: 18,
            paddingTop: 16,
            borderTop: "1px solid var(--md-outline-variant)",
          }}
        >
          <div className="chip-row">
            <button
              className={`m3-chip ${isolated ? "selected" : ""}`}
              onClick={() => setIsolated((v) => !v)}
            >
              <Zap size={13} />
              --isolated（Worker 沙箱隔离）
            </button>
            <button
              className={`m3-chip ${exportArtifacts ? "selected" : ""}`}
              onClick={() => setExportArtifacts((v) => !v)}
            >
              --export-artifacts（导出 SVG 蓝图 + PNG + .schem）
            </button>
          </div>

          <div style={{ display: "flex", gap: 10 }}>
            <button className="btn-pill btn-outlined" onClick={handleCopyCli}>
              {copied ? <Check size={15} color="#188038" /> : <Copy size={15} />}
              {copied ? "已复制 CLI" : "复制等价 CLI"}
            </button>
            <button className="btn-pill btn-primary" onClick={handleLaunch} disabled={submitting}>
              <Play size={15} />
              {submitting ? "正在启动..." : "立即在本地运行"}
            </button>
          </div>
        </div>

        {errorMsg && (
          <div
            style={{
              marginTop: 14,
              padding: "10px 14px",
              borderRadius: 12,
              background: "var(--md-accent-red-soft)",
              color: "var(--md-accent-red)",
              fontSize: 13,
              fontWeight: 500,
            }}
          >
            {errorMsg}
          </div>
        )}

        <div
          style={{
            marginTop: 16,
            padding: "10px 14px",
            borderRadius: 12,
            background: "var(--md-surface-dim)",
            border: "1px solid var(--md-outline-variant)",
            fontFamily: "var(--font-mono)",
            fontSize: 12,
            color: "var(--md-on-surface-variant)",
            overflowX: "auto",
          }}
        >
          {cliPreview}
        </div>
      </div>

      {latestJob && (
        <div className="m3-card">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 10,
              marginBottom: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Terminal size={17} />
              <strong style={{ fontSize: 15 }}>{latestJob.title}</strong>
              <span
                className={`status-badge ${
                  latestJob.status === "completed"
                    ? "status-pass"
                    : latestJob.status === "failed"
                      ? "status-fail"
                      : "status-blue"
                }`}
              >
                {latestJob.status === "running"
                  ? "运行中"
                  : latestJob.status === "completed"
                    ? "已完成"
                    : "失败"}
              </span>
            </div>
            {latestJob.status === "completed" && latestJob.runId && (
              <button
                className="btn-pill btn-tonal btn-sm"
                onClick={() => props.onOpenRun(latestJob.runId!)}
              >
                查看本次详细报告 →
              </button>
            )}
          </div>
          <div className="terminal-box">{latestJob.logs.join("\n")}</div>
        </div>
      )}
    </div>
  );
}
