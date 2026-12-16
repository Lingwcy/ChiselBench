"use client";

import { ArrowUpRight, ShieldCheck } from "lucide-react";
import type { BenchmarkJob } from "@/lib/types";
import { Button, SideSheet } from "./md3";

export function JobLogsSheet(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly jobs: readonly BenchmarkJob[];
  readonly onQuickValidate: () => void;
  readonly onOpenRun: (runId: string) => void;
}) {
  const latest = props.jobs[0];

  return (
    <SideSheet
      open={props.open}
      onClose={props.onClose}
      title="执行日志"
      subtitle={latest ? latest.title : "本地沙箱任务记录"}
      headerExtra={
        latest && (
          <span
            className={`pill ${
              latest.status === "completed"
                ? "pill-pass"
                : latest.status === "failed"
                  ? "pill-fail"
                  : "pill-blue"
            }`}
          >
            {latest.status === "running"
              ? "运行中"
              : latest.status === "completed"
                ? "已完成"
                : "失败"}
          </span>
        )
      }
      footer={
        <>
          <Button variant="tonal" size="sm" onClick={props.onQuickValidate}>
            <ShieldCheck size={14} />
            校验数据集
          </Button>
          {latest?.status === "completed" && latest.runId && (
            <Button
              variant="filled"
              size="sm"
              onClick={() => {
                props.onOpenRun(latest.runId!);
                props.onClose();
              }}
            >
              查看报告
              <ArrowUpRight size={14} />
            </Button>
          )}
        </>
      }
    >
      {props.jobs.length === 0 ? (
        <div
          className="tonal-surface"
          style={{ textAlign: "center", padding: "48px 20px", color: "var(--md-on-surface-variant)" }}
        >
          暂无本次会话的运行记录。点击右上角「新建评测」即可启动。
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {props.jobs.map((job) => (
            <div key={job.id} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 13.5, fontWeight: 600 }}>{job.title}</span>
                <span
                  className={`pill ${
                    job.status === "completed"
                      ? "pill-pass"
                      : job.status === "failed"
                        ? "pill-fail"
                        : "pill-blue"
                  }`}
                >
                  {job.status === "running" ? "运行中" : job.status === "completed" ? "已完成" : "失败"}
                </span>
              </div>
              <div className="terminal-box" style={{ maxHeight: 360 }}>
                {job.logs.length > 0 ? job.logs.join("\n") : "等待输出..."}
              </div>
            </div>
          ))}
        </div>
      )}
    </SideSheet>
  );
}
