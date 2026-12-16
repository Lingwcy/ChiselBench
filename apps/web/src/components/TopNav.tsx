"use client";

import { Activity, Play, Terminal } from "lucide-react";
import { Button, IconButton, Tabs } from "./md3";

export type ActiveTab = "overview" | "leaderboard" | "graphboard" | "inspector";

export function BrandMark({ size = 22 }: { readonly size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="cb-grad" x1="2" y1="26" x2="26" y2="2" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#EA4335" />
          <stop offset="35%" stopColor="#FBBC04" />
          <stop offset="68%" stopColor="#34A853" />
          <stop offset="100%" stopColor="#4285F4" />
        </linearGradient>
      </defs>
      <path
        d="M14 2.5L24.5 8.5V19.5L14 25.5L3.5 19.5V8.5L14 2.5Z"
        stroke="url(#cb-grad)"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <path
        d="M14 14L24.2 8.7M14 14L3.8 8.7M14 14V25.2"
        stroke="url(#cb-grad)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function TopNav(props: {
  readonly activeTab: ActiveTab;
  readonly onSelectTab: (tab: ActiveTab) => void;
  readonly runningCount: number;
  readonly onOpenRunDialog: () => void;
  readonly onOpenLogsSheet: () => void;
}) {
  return (
    <header className="top-nav">
      <div className="top-nav-inner">
        <button className="brand-group" onClick={() => props.onSelectTab("overview")}>
          <BrandMark size={22} />
          <span className="brand-title">ChiselBench</span>
        </button>

        <div className="top-nav-tabs-slot">
          <Tabs<ActiveTab>
            value={props.activeTab}
            onChange={props.onSelectTab}
            options={[
              { value: "overview", label: "概览" },
              { value: "leaderboard", label: "Leaderboard" },
              { value: "graphboard", label: "Graphboard" },
              { value: "inspector", label: "报告" },
            ]}
          />
        </div>

        <div className="nav-actions">
          {props.runningCount > 0 ? (
            <Button variant="tonal" size="sm" onClick={props.onOpenLogsSheet}>
              <Activity size={14} color="#1a73e8" />
              运行中 ({props.runningCount})
            </Button>
          ) : (
            <IconButton label="执行日志" onClick={props.onOpenLogsSheet}>
              <Terminal size={17} />
            </IconButton>
          )}
          <Button variant="filled" size="sm" onClick={props.onOpenRunDialog}>
            <Play size={13} />
            新建评测
          </Button>
        </div>
      </div>
    </header>
  );
}
