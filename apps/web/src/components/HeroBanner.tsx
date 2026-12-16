"use client";

import { useEffect, useRef } from "react";
import { ArrowRight, Play } from "lucide-react";
import { Button } from "./md3";
import { BrandMark } from "./TopNav";

/**
 * Antigravity-inspired open-canvas Hero — zero outer border, subtle radial Google-spectrum dashes.
 */
export function HeroBanner(props: {
  readonly onStartRun: () => void;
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
    for (let i = 0; i < 140; i++) {
      const angle = (i / 140) * Math.PI * 2 + (i % 7) * 0.08;
      const radius = 0.32 + ((i * 37) % 100) / 140;
      particles.push({
        angle,
        radius,
        len: 4 + (i % 5) * 1.3,
        speed: 0.00014 + (i % 4) * 0.00005,
        color: palette[i % palette.length]!,
        alpha: 0.28 + (i % 5) * 0.09,
      });
    }

    const render = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (
        canvas.width !== Math.round(rect.width * dpr) ||
        canvas.height !== Math.round(rect.height * dpr)
      ) {
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);

      const cx = rect.width * 0.5;
      const cy = rect.height * 0.52;
      const scale = Math.max(rect.width, rect.height) * 0.58;

      for (const p of particles) {
        p.angle += p.speed;
        const x = cx + Math.cos(p.angle) * p.radius * scale;
        const y = cy + Math.sin(p.angle) * p.radius * scale * 0.7;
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
    <section className="hero-open">
      <canvas ref={canvasRef} className="hero-canvas" />
      <div className="hero-content">
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            fontSize: 14,
            fontWeight: 500,
            color: "var(--md-on-surface-variant)",
          }}
        >
          <BrandMark size={19} />
          <span>ChiselBench Studio</span>
        </div>

        <h1 className="hero-headline">
          新一代 3D 建筑评测平台，
          <br />
          助你全速验证空间智能
        </h1>

        <p className="hero-subtitle">
          本地确定性体素沙箱，支持一键评测、多模型帕累托对比与四视图建筑蓝图审查。
        </p>

        <div className="hero-actions">
          <Button variant="filled" size="lg" onClick={props.onStartRun}>
            <Play size={15} />
            发起本地评测
          </Button>
          <Button variant="tonal" size="lg" onClick={props.onOpenGraphboard}>
            探索 Graphboard
            <ArrowRight size={15} />
          </Button>
        </div>
      </div>
    </section>
  );
}
