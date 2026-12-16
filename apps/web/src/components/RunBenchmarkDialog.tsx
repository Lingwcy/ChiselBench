"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Copy, Play, Terminal } from "lucide-react";
import type { BenchmarkJob } from "@/lib/types";
import { Button, Dialog, SegmentedButton, SelectMenu, SwitchField, TextField } from "./md3";

export function RunBenchmarkDialog(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onJobStarted: (job: BenchmarkJob) => void;
  readonly onNotify: (msg: string) => void;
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
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showCli, setShowCli] = useState(false);
  const [submitting, setSubmitting] = useState(false);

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
    props.onNotify("已复制等价 CLI 命令");
  };

  const handleLaunch = async () => {
    if (mode === "llm" && !apiKey.trim()) {
      props.onNotify("请填写 API Key（仅通过内存传入，不会落盘）");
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
        throw new Error(data.error ?? "启动失败");
      }
      props.onJobStarted(data.job);
      props.onClose();
      props.onNotify("评测任务已在本地启动");
    } catch (err) {
      props.onNotify(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title="新建评测"
      subtitle="在本地确定性体素沙箱中运行基准测试"
      maxWidth={620}
      footer={
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <Button variant="text" size="sm" onClick={() => setShowCli((v) => !v)}>
              <Terminal size={14} />
              {showCli ? "隐藏命令" : "预览 CLI"}
            </Button>
            <Button variant="text" size="sm" onClick={handleCopyCli}>
              <Copy size={14} />
              复制命令
            </Button>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Button variant="text" onClick={props.onClose}>
              取消
            </Button>
            <Button variant="filled" onClick={handleLaunch} disabled={submitting}>
              <Play size={14} />
              {submitting ? "启动中..." : "开始运行"}
            </Button>
          </div>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <div>
          <SegmentedButton
            value={mode}
            onChange={setMode}
            options={[
              { value: "baseline", label: "离线基线" },
              { value: "llm", label: "大模型 API" },
            ]}
          />
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
          {mode === "baseline" ? (
            <div className="md3-field" style={{ gridColumn: "1 / -1" }}>
              <span className="md3-field-label">基线解</span>
              <SelectMenu
                variant="field"
                value={baseline}
                onChange={setBaseline}
                options={[
                  { value: "reference", label: "reference-gold", hint: "标准参考解 · 100% 校验上限" },
                  { value: "naive", label: "naive-box", hint: "简易石盒 · 0% 防刷分下限" },
                ]}
              />
            </div>
          ) : (
            <>
              <TextField
                label="Model ID"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="deepseek-chat / gpt-4o"
              />
              <TextField
                label="API Base URL"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.deepseek.com/v1"
              />
              <div style={{ gridColumn: "1 / -1" }}>
                <TextField
                  label="API Key（仅内存传入）"
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-..."
                />
              </div>
            </>
          )}

          <div className="md3-field">
            <span className="md3-field-label">数据集划分</span>
            <SelectMenu
              variant="field"
              value={split}
              onChange={setSplit}
              options={[
                { value: "test", label: "test · 16 题", hint: "含 4 个 .schem 蓝图" },
                { value: "dev", label: "dev · 16 题", hint: "开发调优集" },
                { value: "all", label: "all · 32 题", hint: "全量评测" },
              ]}
            />
          </div>

          <div className="md3-field">
            <span className="md3-field-label">工具权限</span>
            <SelectMenu
              variant="field"
              value={regime}
              onChange={setRegime}
              options={[
                { value: "full_dsl", label: "full_dsl", hint: "完整建筑 DSL + 底层图元" },
                { value: "primitive_only", label: "primitive_only", hint: "仅底层图元（消融实验）" },
              ]}
            />
          </div>
        </div>

        {/* Collapsible Advanced Options */}
        <div>
          <button
            type="button"
            className="md3-btn md3-btn-text md3-btn-sm"
            style={{ paddingLeft: 2 }}
            onClick={() => setShowAdvanced((v) => !v)}
          >
            <ChevronDown
              size={15}
              style={{
                transform: showAdvanced ? "rotate(180deg)" : "none",
                transition: "transform 160ms var(--md-motion)",
              }}
            />
            高级配置
          </button>

          {showAdvanced && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 12 }}>
              {mode === "llm" && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                  <div className="md3-field">
                    <span className="md3-field-label">Agent 模式</span>
                    <SelectMenu
                      variant="field"
                      value={agentMode}
                      onChange={setAgentMode}
                      options={[
                        { value: "tool_calling", label: "tool_calling" },
                        { value: "json_loop", label: "json_loop" },
                      ]}
                    />
                  </div>
                  <div className="md3-field">
                    <span className="md3-field-label">反馈模式</span>
                    <SelectMenu
                      variant="field"
                      value={feedback}
                      onChange={setFeedback}
                      options={[
                        { value: "lint_slice2d", label: "lint_slice2d" },
                        { value: "lint_only", label: "lint_only" },
                        { value: "single_shot", label: "single_shot" },
                      ]}
                    />
                  </div>
                  <TextField
                    label="最大轮次"
                    type="number"
                    min={1}
                    max={12}
                    value={maxTurns}
                    onChange={(e) => setMaxTurns(Number(e.target.value))}
                  />
                  <TextField
                    label="并发数"
                    type="number"
                    min={1}
                    max={8}
                    value={concurrency}
                    onChange={(e) => setConcurrency(Number(e.target.value))}
                  />
                </div>
              )}

              <TextField
                label="自定义 Run ID（可选）"
                value={runId}
                onChange={(e) => setRunId(e.target.value)}
                placeholder="留空自动命名"
              />

              <SwitchField
                checked={isolated}
                onChange={setIsolated}
                label="Worker 沙箱隔离"
                description="每个任务在独立 Worker 中执行（--isolated）"
              />
              <SwitchField
                checked={exportArtifacts}
                onChange={setExportArtifacts}
                label="导出可视化蓝图"
                description="生成四视图 SVG、PNG 预览与 .schem 文件"
              />
            </div>
          )}
        </div>

        {showCli && <div className="code-preview">{cliPreview}</div>}
      </div>
    </Dialog>
  );
}
