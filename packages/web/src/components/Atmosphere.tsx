import { useEffect, useRef } from 'react';
import { Engravings } from './Engravings';

export function Atmosphere({ inWorkspace, light }: { inWorkspace: boolean; light: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mode = useRef({ inWorkspace, light });
  mode.current = { inWorkspace, light };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let width = window.innerWidth;
    let height = window.innerHeight;
    let frame = 0;
    let running = false;
    let t = 0;
    let last = 0;
    const cursor = { x: width / 2, y: height / 2 };
    const particles = Array.from({ length: 56 }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      size: Math.random() * 1.1 + 0.25,
      speed: Math.random() * 0.016 + 0.005,
      phase: i * 1.618,
    }));
    const stars = Array.from({ length: 38 }, () => ({ x: Math.random(), y: Math.random() }));
    const moths = Array.from({ length: 3 }, (_, i) => ({
      x: width * (0.2 + i * 0.3),
      y: height * (0.3 + i * 0.17),
    }));

    // Cache softly lit cloud volumes; each frame only composites their layers.
    const fog = document.createElement('canvas');
    fog.width = 640;
    fog.height = 300;
    const fogContext = fog.getContext('2d')!;
    for (let i = 0; i < 22; i++) {
      const x = 80 + Math.random() * 480;
      const y = 90 + Math.random() * 120;
      const radius = 60 + Math.random() * 95;
      const gradient = fogContext.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, 'rgba(145, 158, 184, .095)');
      gradient.addColorStop(0.45, 'rgba(113, 126, 155, .04)');
      gradient.addColorStop(1, 'rgba(85, 98, 130, 0)');
      fogContext.fillStyle = gradient;
      fogContext.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }

    function resize() {
      width = window.innerWidth;
      height = window.innerHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas!.width = width * ratio;
      canvas!.height = height * ratio;
      ctx!.setTransform(ratio, 0, 0, ratio, 0, 0);
    }

    function pointer(event: PointerEvent) {
      cursor.x = event.clientX;
      cursor.y = event.clientY;
      document.documentElement.style.setProperty('--cursor-x', `${cursor.x}px`);
      document.documentElement.style.setProperty('--cursor-y', `${cursor.y}px`);
      if (reduced.matches) draw(last);
    }

    function draw(now: number) {
      const dt = Math.min((now - last) / 1000 || 0, 0.04);
      last = now;
      if (!reduced.matches) t += dt;
      ctx!.clearRect(0, 0, width, height);
      const dim = mode.current.inWorkspace ? 0.36 : 1;
      ctx!.globalAlpha = dim * (mode.current.light ? 0.3 : 1);

      for (let i = 0; i < 10; i++) {
        const cloudWidth = width * (0.6 + (i % 3) * 0.12);
        const cloudHeight = height * (0.3 + (i % 2) * 0.13);
        const x =
          (i % 2 === 0 ? -cloudWidth * 0.46 : width - cloudWidth * 0.55) +
          Math.sin(t * 0.028 + i * 2.3) * 100;
        const y =
          (i < 4 ? -cloudHeight * 0.45 : i < 8 ? height - cloudHeight * 0.55 : height * 0.24) +
          Math.cos(t * 0.036 + i) * 38;
        ctx!.drawImage(fog, x, y, cloudWidth, cloudHeight);
      }

      stars.forEach((star, index) => {
        const x = star.x * width;
        const y = star.y * height;
        const distance = Math.hypot(x - cursor.x, y - cursor.y);
        if (distance > 230) return;
        const alpha = (1 - distance / 230) * 0.3 * dim;
        ctx!.fillStyle = `rgba(164, 201, 197, ${alpha})`;
        ctx!.beginPath();
        ctx!.arc(x, y, 1.1, 0, Math.PI * 2);
        ctx!.fill();
        stars.slice(index + 1).forEach((other) => {
          const ox = other.x * width;
          const oy = other.y * height;
          if (Math.hypot(ox - x, oy - y) < 130) {
            ctx!.strokeStyle = `rgba(134, 185, 180, ${alpha * 0.5})`;
            ctx!.lineWidth = 0.6;
            ctx!.beginPath();
            ctx!.moveTo(x, y);
            ctx!.lineTo(ox, oy);
            ctx!.stroke();
          }
        });
      });

      particles.forEach((particle) => {
        const x =
          ((particle.x + Math.sin(t * 0.07 + particle.phase) * 0.035 + t * 0.001) % 1) * width;
        const y = ((((particle.y - t * particle.speed * 0.1) % 1) + 1) % 1) * height;
        const brightness = 0.15 + (Math.sin(t * 0.45 + particle.phase) + 1) * 0.16;
        ctx!.fillStyle = `rgba(210, 201, 176, ${brightness})`;
        ctx!.beginPath();
        ctx!.arc(x, y, particle.size, 0, Math.PI * 2);
        ctx!.fill();
      });

      moths.forEach((moth, i) => {
        const targetX = cursor.x + Math.sin(t * 0.23 + i * 2.1) * (130 + i * 65);
        const targetY = cursor.y + Math.cos(t * 0.29 + i * 2.7) * (90 + i * 55);
        moth.x += (targetX - moth.x) * (reduced.matches ? 0 : dt * 0.13);
        moth.y += (targetY - moth.y) * (reduced.matches ? 0 : dt * 0.13);
        ctx!.save();
        ctx!.translate(moth.x, moth.y);
        ctx!.rotate(Math.sin(t * 0.8 + i) * 0.5);
        ctx!.scale(0.85, 0.65 + Math.sin(t * 8 + i) * 0.24);
        ctx!.fillStyle = 'rgba(8, 10, 16, .9)';
        ctx!.strokeStyle = 'rgba(158, 153, 135, .28)';
        ctx!.lineWidth = 0.5;
        ctx!.beginPath();
        ctx!.moveTo(0, 0);
        ctx!.bezierCurveTo(-12, -11, -13, 1, -4, 4);
        ctx!.quadraticCurveTo(-4, 9, 0, 4);
        ctx!.quadraticCurveTo(4, 9, 4, 4);
        ctx!.bezierCurveTo(13, 1, 12, -11, 0, 0);
        ctx!.fill();
        ctx!.stroke();
        ctx!.beginPath();
        ctx!.moveTo(-2, -4);
        ctx!.lineTo(0, 0);
        ctx!.lineTo(2, -4);
        ctx!.stroke();
        ctx!.restore();
      });
      ctx!.globalAlpha = 1;
      if (running && !reduced.matches) frame = requestAnimationFrame(draw);
    }

    function manageAnimation() {
      cancelAnimationFrame(frame);
      running = !document.hidden && !reduced.matches;
      last = performance.now();
      if (!document.hidden) draw(last);
    }

    resize();
    manageAnimation();
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', pointer, { passive: true });
    document.addEventListener('visibilitychange', manageAnimation);
    reduced.addEventListener('change', manageAnimation);
    return () => {
      running = false;
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', pointer);
      document.removeEventListener('visibilitychange', manageAnimation);
      reduced.removeEventListener('change', manageAnimation);
    };
  }, []);

  return (
    <div className={`atmosphere ${inWorkspace ? 'atmosphere--workspace' : ''}`} aria-hidden="true">
      <div className="ambient-light" />
      <div className="engraving-ambient">
        <Engravings />
      </div>
      <div className="engraving-reveal">
        <Engravings />
      </div>
      <div className="cursor-lantern" />
      <canvas ref={canvasRef} className="atmosphere-canvas" />
      <div className="film-grain" />
    </div>
  );
}
