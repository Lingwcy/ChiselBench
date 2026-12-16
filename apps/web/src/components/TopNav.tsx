"use client";

import {
  Activity,
  BarChart3,
  FileSearch,
  Play,
  ShieldCheck,
  Sparkles,
  Trophy,
} from "lucide-react";

export type ActiveTab = "guide" | "leaderboard" | "graphboard" | "inspector";

export function BrandMark({ size = 24 }: { readonly size?: number }) {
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
  readonly onQuickValidate: () => void;
}) {
  const tabs: Array<{ readonly id: ActiveTab; readonly label: string; readonly icon: React.ReactNode }> = [
    { id: "guide", label: "评测引导", icon: <Sparkles size={15} /> },
    { id: "leaderboard", label: "Leaderboard", icon: <Trophy size={15} /> },
    { id: "graphboard", label: "Graphboard", icon: <BarChart3 size={15} /> },
    { id: "inspector", label: "报告与产物", icon: <FileSearch size={15} /> },
  ];

  return (
    <header className="top-nav">
      <div className="top-nav-inner">
        <button className="brand-group" onClick={() => props.onSelectTab("guide")}>
          <BrandMark size={24} />
          <span className="brand-title">ChiselBench</span>
          <span className="brand-badge">v1.0 Local Studio</span>
        </button>

        <nav className="nav-tabs" aria-label="Primary navigation">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              className={`nav-tab ${props.activeTab === tab.id ? "active" : ""}`}
              onClick={() => props.onSelectTab(tab.id)}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </nav>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {props.runningCount > 0 && (
            <span className="status-badge status-blue">
              <Activity size={13} />
              运行中 ({props.runningCount})
            </span>
          )}
          <button className="btn-pill btn-outlined btn-sm" onClick={props.onQuickValidate}>
            <ShieldCheck size={15} />
            校验数据集
          </button>
          <button
            className="btn-pill btn-primary btn-sm"
            onClick={() => props.onSelectTab("guide")}
          >
            <Play size={14} />
            发起评测
          </button>
        </div>
      </div>
    </header>
  );
}
