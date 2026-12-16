"use client";

import { useEffect, useRef } from "react";
import { ArrowRight, BarChart3, Play, ShieldCheck } from "lucide-react";
import type { DatasetOverview } from "@/lib/types";
import { BrandMark } from "./TopNav";

/**
 * Antigravity-inspired clean white Hero with subtle radial Google-spectrum particle dashes.
 */
export function HeroBanner(props: {
  readonly dataset?: DatasetOverview;
  readonly runCount: number;
  readonly onStartGuide: () => void;
  readonly onOpenGraphboard: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const palette = ["#4285F4", "#5E7CE2", "#A142F4", "#EA4335", "#FBBC04", "#34A853"];
    let animId = 0;

    type Particle = {
      angle: number;
      radius: number;
      len: number;
      speed: number;
      color: string;
      alpha: number;
    };

    const particles: Particle[] = [];
    for (let i = 0; i < 150; i++) {
      const angle = (i / 150) * Math.PI * 2 + (i % 7) * 0.08;
      const radius = 0.28 + ((i * 37) % 100) / 145;
      particles.push({
        angle,
        radius,
        len: 4 + (i % 5) * 1.4,
        speed: 0.00018 + (i % 4) * 0.00006,
        color: palette[i % palette.length]!,
        alpha: 0.35 + (i % 5) * 0.1,
      });
    }

    const render = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);

      const cx = rect.width * 0.5;
      const cy = rect.height * 0.52;
      const scale = Math.max(rect.width, rect.height) * 0.55;

      for (const p of particles) {
        p.angle += p.speed;
        const x = cx + Math.cos(p.angle) * p.radius * scale;
        const y = cy + Math.sin(p.angle) * p.radius * scale * 0.72;
        const dx = Math.cos(p.angle) * p.len;
        const dy = Math.sin(p.angle) * p.len;

        ctx.strokeStyle = p.color;
        ctx.globalAlpha = p.alpha;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + dx, y + dy);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      animId = window.requestAnimationFrame(render);
    };

    render();
    return () => window.cancelAnimationFrame(animId);
  }, []);

  return (
    <section className="hero-wrap">
      <canvas ref={canvasRef} className="hero-canvas" />
      <div className="hero-content">
        <div className="hero-kicker">
          <BrandMark size={22} />
          <span>ChiselBench v{props.dataset?.version ?? "1.0.0"}</span>
        </div>

        <h1 className="hero-headline">
          新一代 3D 建筑评测平台，
          <br />
          助你全速验证模型空间能力
        </h1>

        <p className="hero-subtitle">
          本地一键运行确定性体素沙箱评测，实时查看多模型 Leaderboard、成本-性能帕累托
          Graphboard、四视图建筑蓝图与统计显著性对比。
        </p>

        <div className="hero-actions">
          <button className="btn-pill btn-primary" onClick={props.onStartGuide}>
            <Play size={15} />
            开始引导评测
          </button>
          <button className="btn-pill btn-tonal" onClick={props.onOpenGraphboard}>
            <BarChart3 size={15} />
            查看 Graphboard
          </button>
        </div>

        <div className="hero-pill-bar">
          <ShieldCheck size={15} color="#188038" />
          <span>
            已加载 <strong>{props.dataset?.totalTasks ?? 32}</strong> 题对称数据集（
            {props.dataset?.splits.dev ?? 16} dev / {props.dataset?.splits.test ?? 16} test ·{" "}
            {props.dataset?.schemTasks ?? 4} 个 `.schem` 二进制蓝图）· 当前已有{" "}
            <strong>{props.runCount}</strong> 条评测记录
          </span>
          <ArrowRight size={14} />
        </div>
      </div>
    </section>
  );
}
