import { useEffect, useRef } from "react";
import { telegramApp } from "../telegram/webapp";
import spriteUrl from "./assets/platinum-koi.png";
import { drawKoi, swimPose } from "./swim";

export function Koi() {
  const stageRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const stage = stageRef.current;
    const body = bodyRef.current;
    const canvas = canvasRef.current;
    const sprite = imageRef.current;
    if (!stage || !body || !canvas || !sprite || typeof ResizeObserver === "undefined") return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const app = telegramApp();
    let active = app?.isActive !== false;
    let frame = 0;
    let previous = 0;
    let elapsed = 0;
    let sceneWidth = 0;
    let sceneHeight = 0;
    let width = 0;
    let height = 0;
    let budget = 1000 / 60;
    let nextPaint = 0;
    function stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      previous = 0;
      nextPaint = 0;
    }
    function render(now: number) {
      if (!ctx || !sprite || !stage || !body) return;
      const dt = previous ? now - previous : 0;
      if (now < nextPaint - 0.75) {
        frame = requestAnimationFrame(render);
        return;
      }
      elapsed += Math.min(dt, 80) / 1000;
      previous = now;
      if (!nextPaint) nextPaint = now;
      nextPaint += (1 + Math.floor(Math.max(0, now - nextPaint) / budget)) * budget;
      const start = performance.now();
      const { x, y, heading } = swimPose(sceneWidth, sceneHeight, elapsed);
      body.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${heading}rad)`;
      drawKoi(ctx, sprite, width, height, elapsed);
      if (performance.now() - start > 14) budget = 1000 / 30;
      if (!stage.hasAttribute("data-swimming")) stage.dataset.swimming = "";
      frame = requestAnimationFrame(render);
    }
    function sync() {
      stop();
      if (!stage || !body || !canvas || !sprite || !ctx) return;
      if (media.matches) {
        delete stage.dataset.swimming;
        body.style.removeProperty("transform");
        canvas.width = 0;
        return;
      }
      if (document.hidden || !active || !sprite.complete || !sprite.naturalWidth) return;
      sceneWidth = stage.clientWidth;
      sceneHeight = stage.clientHeight;
      width = body.clientWidth;
      height = body.clientHeight;
      if (!width || !height) return;
      const density = Math.min(window.devicePixelRatio || 1, 1.5, 1200 / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * density));
      canvas.height = Math.max(1, Math.round(height * density));
      ctx.setTransform(density, 0, 0, density, 0, 0);
      frame = requestAnimationFrame(render);
    }
    function activate() {
      active = true;
      sync();
    }
    function deactivate() {
      active = false;
      stop();
    }
    const observer = new ResizeObserver(sync);
    observer.observe(stage);
    sprite.addEventListener("load", sync);
    media.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    const lifecycle = app?.isVersionAtLeast("8.0");
    if (lifecycle) {
      app?.onEvent("activated", activate);
      app?.onEvent("deactivated", deactivate);
    }
    sync();
    return () => {
      stop();
      observer.disconnect();
      sprite.removeEventListener("load", sync);
      media.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      if (lifecycle) {
        app?.offEvent("activated", activate);
        app?.offEvent("deactivated", deactivate);
      }
      canvas.width = 0;
      canvas.height = 0;
    };
  }, []);
  return (
    <div className="welcome-koi" ref={stageRef} aria-hidden="true">
      <div className="koi-body" ref={bodyRef}>
        <img src={spriteUrl} alt="" ref={imageRef} draggable={false} />
        <canvas ref={canvasRef} />
      </div>
    </div>
  );
}
